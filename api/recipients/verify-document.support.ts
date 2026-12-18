import { Server, type Context } from "@recommand/lib/api";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { actionSuccess, actionFailure } from "@recommand/lib/utils";
import { type AuthenticatedTeamContext, type AuthenticatedUserContext } from "@core/lib/auth-middleware";
import { describeRoute } from "hono-openapi";
import { anyCredentialSecurity } from "@peppol/utils/openapi";
import {
    describeErrorResponse,
    describeSuccessResponse,
} from "@core/lib/api-docs";
import { requireIntegrationSupportedTeamAccess, type CompanyAccessContext } from "@peppol/utils/auth-middleware";
import { verifyDocumentSupport } from "@peppol/data/recipient";
import { getTeamExtension } from "@peppol/data/teams";
import {
    isSimulatedPlayground,
    playgroundRecipientAccepts,
    resolvePlaygroundAddress,
} from "@peppol/data/playground/recipients";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import { peppolProfileSchema } from "@peppol/utils/parsing/send-document";
import { getPeppolProfilePairs, resolveDocTypeId, resolveTechnicalPair } from "@peppol/utils/type-repository/peppol";

const server = new Server();

const verifyDocumentSupportRouteDescription = describeRoute({
    operationId: "verifyDocumentSupport",
    description: "Check whether a Peppol address is registered to receive one specific document type, optionally under one specific process. Use it before sending a document type the recipient may not accept. A lookup that fails, including an address that is registered but not for this document type, is not an error: the response is `{ isValid: false }` with no further fields. In a playground that is not connected to the Peppol Test Network, an address that belongs to a company in the same playground is checked against that company's document types, and the response has no SMP or endpoint fields; any other address is checked against the production network, as the send endpoint does.",
    summary: "Verify Document Support",
    security: anyCredentialSecurity,
    tags: ["Recipients"],
    responses: {
        ...describeSuccessResponse("Successfully verified document support", z.object({
            isValid: z.boolean().openapi({ description: "Whether the recipient could be resolved in the Peppol network for this document type. A lookup failure also returns false." }),
            smpUrl: z.string().optional().openapi({ description: "The SMP URL of the recipient. Absent when the lookup failed." }),
            serviceProvider: z.string().nullable().optional().openapi({ description: "Service description from the endpoint metadata. Absent when the lookup failed." }),
            serviceEndpoint: z.string().nullable().optional().openapi({ description: "The endpoint URL the document would be delivered to. Absent when the lookup failed." }),
            technicalContact: z.string().nullable().optional().openapi({ description: "Technical contact URL published by the receiving access point. Absent when the lookup failed." }),
            certificateExpiry: z.string().datetime().nullable().optional().openapi({ description: "When the receiving access point's certificate expires. Absent when the lookup failed." }),
        }).openapi({ description: "Whether the recipient can receive this document type over Peppol, and the endpoint it would be delivered to." })),
        ...describeErrorResponse(400, "Invalid profile, document type or process combination"),
        ...describeErrorResponse(401, "Unauthorized"),
    },
});

const verifyDocumentSupportJsonBodySchema = z.object({
    peppolAddress: z.string().openapi({ description: "The Peppol address of the recipient to verify.", examples: ["0208:987654321"] }),
    documentProfile: peppolProfileSchema.optional().openapi({
        description: "Use a business document type and check the exact Peppol registrations for this profile.",
    }),
    documentType: z.string().openapi({ description: "The document type to verify. You can use a full document type ID, or the simplified versions (e.g. \"invoice\", \"creditNote\", \"selfBillingInvoice\", \"selfBillingCreditNote\", ...).", examples: ["urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1"] }),
    processId: z.string().optional().openapi({ description: "Optional process to verify the document type against, with or without its scheme prefix. When omitted, any published process is accepted except for generic EN 16931 CII, which requires D16B and urn:fdc:peppol.eu:poacc:en16931:any.", examples: ["urn:fdc:peppol.eu:2017:poacc:billing:01:1.0"] }),
}).openapi({
    description: "The Peppol address to check, and the document type, and optionally the process, it should receive.",
});

type VerifyDocumentSupportContext = Context<AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext, string, { in: { json: z.input<typeof verifyDocumentSupportJsonBodySchema> }, out: { json: z.infer<typeof verifyDocumentSupportJsonBodySchema> } }>;

const _verifyDocumentSupportMinimal = server.post(
    "/verify-document-support",
    requireIntegrationSupportedTeamAccess({ documentTeamHeader: true }),
    verifyDocumentSupportRouteDescription,
    zodValidator("json", verifyDocumentSupportJsonBodySchema),
    _verifyDocumentSupportImplementation,
);

const _verifyDocumentSupport = server.post(
    "/verifyDocumentSupport",
    requireIntegrationSupportedTeamAccess({ documentTeamHeader: true }),
    describeRoute({ hide: true, security: anyCredentialSecurity }),
    zodValidator("json", verifyDocumentSupportJsonBodySchema),
    _verifyDocumentSupportImplementation,
);

async function _verifyDocumentSupportImplementation(c: VerifyDocumentSupportContext) {
    const { peppolAddress, documentType, processId, documentProfile } = c.req.valid("json");
    const type = getDocumentType(documentType);
    const technical = !documentProfile && resolveTechnicalPair(resolveDocTypeId(documentType), processId);
    if (technical === null) {
        return c.json(actionFailure({ documentType: ["Generic EN 16931 CII requires D16B with the en16931:any process."] }), 400);
    }
    const pairs = technical ? [technical]
        : type && documentProfile ? getPeppolProfilePairs({ documentProfile, documentType: type.key, operation: "verify" }) : [];
    if (!pairs.length) {
        return c.json(actionFailure({ documentProfile: ["Choose a Peppol profile supported by this business document type."] }), 400);
    }
    const selected = documentProfile && type && processId !== undefined
        ? getPeppolProfilePairs({ documentProfile, documentType: type.key, operation: "verify", processId })
        : pairs;
    if (!selected.length) {
        return c.json(actionFailure({ processId: ["This process is not supported by the selected profile."] }), 400);
    }
    try {
        const teamExtension = await getTeamExtension(c.var.team.id);

        // Answered from the same place a send would be routed from.
        if (teamExtension && isSimulatedPlayground(teamExtension)) {
            const playgroundAddress = await resolvePlaygroundAddress({ recipientAddress: peppolAddress, playgroundTeamId: c.var.team.id });
            if (playgroundAddress?.kind === "unknown") {
                return c.json(actionSuccess({ isValid: false }));
            }
            if (playgroundAddress?.kind === "company") {
                return c.json(actionSuccess({
                    isValid: selected.some((pair) => playgroundRecipientAccepts(playgroundAddress.recipient, pair.docTypeId, pair.processId)),
                }));
            }
        }

        for (const pair of selected) {
            try {
                const { smpUrl, endpointDetails } = await verifyDocumentSupport({
                    recipientAddress: peppolAddress,
                    documentType: pair.docTypeId,
                    processId: pair.processId,
                    useTestNetwork: teamExtension?.useTestNetwork ?? false,
                });
                return c.json(actionSuccess({ isValid: true, smpUrl, ...endpointDetails }));
            } catch (error) {
                if (pair === selected.at(-1)) throw error;
            }
        }
        return c.json(actionSuccess({ isValid: false }));
    } catch (error) {
        console.error(error);
        return c.json(actionSuccess({ isValid: false }));
    }
}

export type VerifyDocumentSupport = typeof _verifyDocumentSupport | typeof _verifyDocumentSupportMinimal;

export default server;
