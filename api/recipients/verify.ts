import { Server, type Context } from "@recommand/lib/api";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { actionSuccess } from "@recommand/lib/utils";
import { type AuthenticatedTeamContext, type AuthenticatedUserContext } from "@core/lib/auth-middleware";
import { describeRoute } from "hono-openapi";
import { anyCredentialSecurity } from "@peppol/utils/openapi";
import { describeSuccessResponse } from "@core/lib/api-docs";
import { requireIntegrationSupportedTeamAccess, type CompanyAccessContext } from "@peppol/utils/auth-middleware";
import { lookUpRecipient } from "@peppol/data/recipient-lookup";
import { includeLookupTraceField, lookupFailureFields } from "./lookup-schemas";

const server = new Server();

/** A document type a participant is registered to receive, with endpoint details when they were requested. */
const supportedDocumentTypeResponse = z
    .object({
        certificateExpiry: z.string().datetime().nullable().optional().openapi({ description: "When the access point's certificate expires." }),
        docTypeId: z.string().openapi({ description: "Full Peppol document type identifier." }),
        name: z.string().openapi({ description: "Human-readable document type name." }),
        serviceEndpoint: z.string().nullable().optional().openapi({ description: "The endpoint URL." }),
        serviceProvider: z.string().nullable().optional().openapi({ description: "Service description from the endpoint metadata." }),
        technicalContact: z.string().nullable().optional().openapi({ description: "Technical contact URL." }),
    })
    .openapi({ ref: "SupportedDocumentType" });

const verifyRecipientRouteDescription = describeRoute({
    operationId: "verifyRecipient",
    description: "Look a Peppol address up in the SMP and report what the participant behind it is registered to receive. Use it before sending to check that an address exists and to see its document types. A lookup that fails, including for an address that is not registered at all, is not an error: the response is `{ isValid: false }` with `failureReason` and `failureMessage` saying why, and none of the participant's fields. Pass `includeLookupTrace` to see each step of the lookup. In a playground that is not connected to the Peppol Test Network, an address that belongs to a company in the same playground reports that company's document types, without SMP or endpoint fields; any other address is looked up on the production network, as the send endpoint does.",
    summary: "Verify Recipient",
    security: anyCredentialSecurity,
    tags: ["Recipients"],
    responses: {
        ...describeSuccessResponse("Successfully verified recipient", z.object({
            isValid: z.boolean().openapi({ description: "Whether the recipient could be resolved in the Peppol network. A lookup failure also returns false." }),
            smpUrl: z.string().optional().openapi({ description: "The SMP URL of the recipient. Absent when the lookup failed." }),
            serviceMetadataReferences: z.array(z.string()).optional().openapi({ description: "The service metadata references of the recipient. Absent when the lookup failed." }),
            smpHostnames: z.array(z.string()).optional().openapi({ description: "The SMP hostnames of the recipient. Absent when the lookup failed." }),
            supportedDocuments: z.array(supportedDocumentTypeResponse).optional().openapi({ description: "Document types supported by this participant. Includes endpoint details when includeEndpointDetails is true. Absent when the lookup failed." }),
            companyName: z.string().nullable().optional().openapi({ description: "Company name from SMP business card." }),
            countryCode: z.string().nullable().optional().openapi({ description: "Country code from SMP business card." }),
            ...lookupFailureFields,
        }).openapi({ description: "Whether the recipient can be reached over Peppol, and what it publishes there: its SMP, the document types it supports and its business card." })),
    },
});

const verifyRecipientJsonBodySchema = z.object({
    peppolAddress: z.string().openapi({ description: "The Peppol address of the recipient to verify." }),
    includeEndpointDetails: z.boolean().optional().openapi({ description: "If true, fetches endpoint details for all supported document types." }),
    includeBusinessCard: z.boolean().optional().openapi({ description: "If true, fetches the business card from the SMP for company name and country." }),
    includeLookupTrace: includeLookupTraceField,
}).openapi({
    description: "The Peppol address to look up, and which details of its registration to include.",
});

type VerifyRecipientContext = Context<AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext, string, { in: { json: z.input<typeof verifyRecipientJsonBodySchema> }, out: { json: z.infer<typeof verifyRecipientJsonBodySchema> } }>;

const _verifyRecipient = server.post(
    "/verify",
    requireIntegrationSupportedTeamAccess({ documentTeamHeader: true }),
    verifyRecipientRouteDescription,
    zodValidator("json", verifyRecipientJsonBodySchema),
    _verifyRecipientImplementation,
);

async function _verifyRecipientImplementation(c: VerifyRecipientContext) {
    return c.json(actionSuccess(await lookUpRecipient(c.var.team.id, c.req.valid("json"))));
}

// The same lookup for the dashboard, whose session does not carry a team the way
// an API key does: the team is named in the path instead.
const _verifyRecipientForTeam = server.post(
    "/:teamId/verify",
    requireIntegrationSupportedTeamAccess(),
    describeRoute({ hide: true }),
    zodValidator("json", verifyRecipientJsonBodySchema),
    _verifyRecipientImplementation,
);

export type VerifyRecipient = typeof _verifyRecipient | typeof _verifyRecipientForTeam;

export default server;