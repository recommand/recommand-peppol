import { Server, type Context } from "@recommand/lib/api";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { actionSuccess } from "@recommand/lib/utils";
import type { AuthenticatedTeamContext, AuthenticatedUserContext } from "@core/lib/auth-middleware";
import { describeRoute } from "hono-openapi";
import { anyCredentialSecurity } from "@peppol/utils/openapi";
import { openEnum, describeErrorResponse, describeSuccessResponse, describeValidationErrorResponse } from "@core/lib/api-docs";
import { requireIntegrationSupportedTeamAccess, type CompanyAccessContext } from "@peppol/utils/auth-middleware";
import { validateXmlDocument } from "@peppol/data/validation/client";
import { validationResponse, type ValidationProfile } from "@peppol/types/validation";
import { normalizeProcessId } from "@peppol/utils/parsing/process-id";
import { detectPeppolCodec, getPeppolCodecByDocTypeId, getValidationProfile } from "@peppol/utils/type-repository/peppol";
import { selfDeclaredDocTypeId } from "@peppol/utils/type-repository/document-codecs/xml-detection";

const server = new Server();

const frenchProfiles = ["fr-cius", "fr-extended", "fr-facturx"] as const satisfies readonly ValidationProfile[];
const frenchValidationProfile = z.enum(frenchProfiles).openapi({
    ref: "FrenchValidationProfile",
    description: "A set of French rules: `fr-cius` (French CIUS), `fr-extended` (French Extended) or `fr-facturx` (French Factur-X).",
});
const appliedValidationProfile = z.enum([...frenchProfiles, "de-zugferd-en16931"] as const satisfies readonly ValidationProfile[]).openapi({
    ref: "AppliedValidationProfile",
    description: "A set of rules the validation service cannot pick from the document's content alone.",
});

const validateXmlJsonBodySchema = z.object({
    xml: z.string().min(1).openapi({ description: "The XML document to validate, as a string." }),
    doctypeId: z.string().optional().openapi({
        description: "The document type identifier the document would be sent as. Optional: when left out, the format is detected from the document's content, as when sending raw XML.",
    }),
    processId: z.string().optional().openapi({
        description: "The process the document would be sent over. Optional: it helps tell formats apart that look the same, such as a plain EN 16931 CII sent over a French billing process.",
    }),
    validationProfile: frenchValidationProfile.optional().openapi({
        description: "The French rules to apply when the document's content cannot tell them apart: `fr-cius` (French CIUS), `fr-extended` (French Extended) or `fr-facturx` (French Factur-X). Optional: when left out, the profile follows from `doctypeId` or the detected format, as when sending.",
    }),
});

const detectedDocumentFormat = z
    .object({
        key: z.string().openapi({ description: "Recommand's key for the format." }),
        name: z.string().openapi({ description: "The format's name.", examples: ["Peppol BIS Billing 3.0 Invoice"] }),
        docTypeId: z.string().openapi({ description: "The format's Peppol document type identifier." }),
    })
    .openapi({ ref: "DetectedDocumentFormat" });

const validateXmlResponse = z.object({
    validation: validationResponse,
    documentFormat: detectedDocumentFormat
        .nullable()
        .openapi({ description: "The format the document was recognised as, from `doctypeId` or its content. Null when it was not recognised; the validation service then picks the rules from the document alone." }),
    validationProfile: openEnum(appliedValidationProfile).nullable().openapi({ description: "The validation profile that was applied, if any." }),
}).openapi({ description: "The validation result sending would give for this document, and what it was validated as." });

type ValidateXmlContext = Context<
    AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext,
    string,
    { in: { json: z.input<typeof validateXmlJsonBodySchema> }; out: { json: z.infer<typeof validateXmlJsonBodySchema> } }
>;

const validateXmlRouteDescription = describeRoute({
    hide: true,
    operationId: "validateXml",
    description:
        "Validate an XML document exactly as sending would, without sending or storing it. The rules are picked from the document's content, as when sending raw XML; pass `doctypeId`, `processId` or `validationProfile` for the cases content cannot tell apart, such as the French CIUS. An invalid document is not an error: `validation.result` is `\"invalid\"` and the findings are in `validation.errors`.",
    summary: "Validate XML",
    security: anyCredentialSecurity,
    tags: ["Sending"],
    responses: {
        ...describeSuccessResponse("The validation result", validateXmlResponse),
        ...describeErrorResponse(401, "Unauthorized"),
        ...describeValidationErrorResponse("No XML document was given"),
    },
});

async function _validateXmlImplementation(c: ValidateXmlContext) {
    const { xml, doctypeId, processId, validationProfile } = c.req.valid("json");
    // The format and profile are resolved as sending raw XML resolves them.
    const codec = doctypeId
        ? getPeppolCodecByDocTypeId(doctypeId)
        : detectPeppolCodec(xml, { processId: processId ? normalizeProcessId(processId) : undefined });
    const docTypeId = doctypeId ?? codec?.peppol.docTypeId ?? selfDeclaredDocTypeId(xml);
    const profile = validationProfile ?? (docTypeId ? getValidationProfile(docTypeId) : undefined);
    const validation = await validateXmlDocument(xml, { profile });
    return c.json(
        actionSuccess({
            validation,
            documentFormat: codec ? { key: codec.key, name: codec.translatableTitle, docTypeId: codec.peppol.docTypeId } : null,
            validationProfile: profile ?? null,
        }),
    );
}

const _validateXml = server.post(
    "/validate-xml",
    requireIntegrationSupportedTeamAccess({ documentTeamHeader: true }),
    validateXmlRouteDescription,
    zodValidator("json", validateXmlJsonBodySchema),
    _validateXmlImplementation,
);

export type ValidateXml = typeof _validateXml;

export default server;
