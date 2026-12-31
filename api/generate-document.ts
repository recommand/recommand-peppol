import { selectOutput, invalidSelection } from "@peppol/utils/pipelines/sending/profile-selection";
import { getDocumentProfileId } from "@peppol/utils/type-repository/document-profiles";
import { getDocumentProfile } from "@peppol/utils/type-repository/document-profiles/catalogue";
import { getPeppolCodecByDocTypeId } from "@peppol/utils/type-repository/peppol";
import {
  describeErrorResponse,
  describeValidationErrorResponse,
  openEnum,
} from "@core/lib/api-docs";
import type {
  AuthenticatedTeamContext,
  AuthenticatedUserContext,
} from "@core/lib/auth-middleware";
import { documentRenderContext } from "@peppol/utils/document-render-context";
import { resolveDocumentLanguage } from "@peppol/data/document-language";
import type { DocumentLanguage } from "@peppol/utils/document-language";
import { getSendingCompanyIdentifier } from "@peppol/data/company-identifiers";
import { getRecipientCapabilities, type RecipientCapabilities } from "@peppol/data/recipient-capabilities";
import {
  type CompanyAccessContext,
  requireIntegrationSupportedCompanyAccess,
  requirePermission,
  requireTransactionEntitlement,
} from "@peppol/utils/auth-middleware";
import { normalizePeppolAddress } from "@peppol/utils/parsing/peppol-address";
import {
  DocumentType,
  documentProfilesGuide,
  documentRequestSchema,
  documentTypeSchema,
  sendDocumentBaseShape,
  generationProfileSchema,
  visualPdfSchema,
} from "@peppol/utils/parsing/send-document";
import { documentTypeProfileSchema } from "@peppol/utils/type-repository/document-profiles/schema";
import { SendingFailure } from "@peppol/utils/pipelines/sending/errors";
import { assertSendingSupported } from "@peppol/utils/pipelines/sending/sending-policy";
import { prepareJsonDocument } from "@peppol/utils/pipelines/sending/prepare-json-document";
import { buildHybridInvoice, hybridInvoiceSource } from "@peppol/utils/pipelines/sending/hybrid-invoice";
import type { SendingInput } from "@peppol/utils/pipelines/sending/types";
import type { Company } from "@peppol/data/companies";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import { contentDisposition } from "@peppol/utils/attachment-filenames";
import { pdfFilename, renderPdfBytes } from "@peppol/utils/pdf-attachment-helper";
import { validateDocument } from "@peppol/utils/pipelines/sending/validate-document";
import { Server, type Context } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { zodResolver, zodValidator } from "@recommand/lib/zod-validator";
import { accepts } from "hono/accepts";
import { describeRoute } from "hono-openapi";
import { ulid } from "ulid";
import { z } from "zod";

const server = new Server();

// Raw XML has nothing to generate, so it is dropped from the document types
// this endpoint takes. The list is derived from the send schema rather than
// spelled out again, so a newly supported document type is accepted here too.
const generateDocumentTypes = documentTypeSchema.options.filter(
  (type): type is Exclude<DocumentType, typeof DocumentType.XML> =>
    type !== DocumentType.XML,
);

const generationProfileDescription = (type: DocumentType) =>
  [
    "Select an exact profile for this document type.",
    type === DocumentType.INVOICE || type === DocumentType.CREDIT_NOTE
      ? "Use factur-x-en16931 for a verified Factur-X / ZUGFeRD PDF."
      : "",
    `Omit doctypeId when selecting a profile. See ${documentProfilesGuide}.`,
  ].filter(Boolean).join(" ");

const { email: _email, ...generateBaseShape } = {
  ...sendDocumentBaseShape,
  documentProfile: generationProfileSchema.optional().openapi({
    description: "Select an exact profile for this document type. Use factur-x-en16931 for a verified Factur-X / ZUGFeRD PDF. Omit doctypeId when selecting a profile.",
  }),
  format: visualPdfSchema,
  recipient: z.string().nullable().optional().openapi({
    description: "Required for automatic selection. For explicit XML profiles provide a recipient or the necessary electronic address in the document. PDF generation skips Peppol discovery.",
    examples: ["0208:987654321"],
  }),
};

const generateSchema = documentRequestSchema(
  generateBaseShape,
  generateDocumentTypes,
  "GenerateRequest",
  (type) => ({
    documentProfile: documentTypeProfileSchema("generate", type)
      .optional()
      .openapi({ description: generationProfileDescription(type) }),
  }),
).openapi({
  description: "The document to generate, as for sending it, without the email delivery options or a raw XML document.",
});

const generateParamSchema = z.object({
  companyId: z.string().openapi({
    description:
      "The ID of the company the document is generated for. Its Peppol identifier is written into the document as the sender.",
    examples: ["c_01JQZ8X0M4T7RB6K9V2NDHW3PA"],
  }),
});

type GenerateContext = Context<
  AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext,
  string,
  {
    in: {
      json: z.input<typeof generateSchema>;
      param: z.input<typeof generateParamSchema>;
    };
    out: {
      json: z.infer<typeof generateSchema>;
      param: z.infer<typeof generateParamSchema>;
    };
  }
>;

const generateResponse = z.object({
  format: z.enum(["ubl", "cii", "cdar"]).openapi({ ref: "GeneratedXMLFormat" }),
  documentProfile: z.string().nullable(),
  success: z.literal(true),
  xml: z.string().openapi({
    description: "The generated XML document.",
  }),
  documentType: z.string().openapi({
    description: "The type of the generated document.",
    examples: [DocumentType.INVOICE],
  }),
  doctypeId: z.string().openapi({
    description: "The document type identifier the document was generated for.",
    examples: [
      "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1",
    ],
  }),
  processId: z.string().openapi({
    description: "The process identifier the document was generated for.",
    examples: ["urn:fdc:peppol.eu:2017:poacc:billing:01:1.0"],
  }),
}).openapi({
  description: "The generated XML, with the document type and process it was generated for.",
  ref: "XMLGenerateResponse",
});

const pdfResponse = z.object({
  documentType: z.string(),
  format: z.literal("pdf"),
  documentProfile: openEnum(z.enum(["factur-x-en16931", "fr-factur-x-en16931"])).nullable(),
  success: z.literal(true),
  file: z.object({
    filename: z.string(),
    mimeType: z.literal("application/pdf"),
    content: z.string().openapi({ description: "Base64-encoded PDF." }),
  }).openapi({ ref: "GeneratedFile" }),
  xml: z.string().optional().openapi({ description: "The embedded CII of a Factur-X / ZUGFeRD PDF." }),
  doctypeId: z.string().optional().openapi({
    description: "For French Factur-X, the Peppol document type the PDF was generated for.",
  }),
  processId: z.string().optional().openapi({
    description: "For French Factur-X, the French process the PDF was generated for.",
  }),
  warnings: z.array(z.string()).optional(),
}).openapi({ ref: "PDFGenerateResponse" });

const routeDescription = describeRoute({
  operationId: "generate",
  description:
    "Generate a document without delivery, storage or subscription usage. By default the recipient determines the XML format just as for send. Naming both doctypeId and processId skips discovery. This does not verify reachability. For a visual PDF or factur-x-en16931 omit those identifiers, and for fr-factur-x-en16931 omit doctypeId. Both Factur-X profiles use the first embedded PDF as the layout or render one, in your own `pdfGeneration.template` when you pass it, and fr-factur-x-en16931 returns the PDF that send would transmit over the French process. X-Recommand-Warning and the JSON warnings say when a supplied PDF was replaced, or was used instead of the template. Returns JSON by default. Request application/pdf or application/xml explicitly for the corresponding file bytes.",
  summary: "Generate Document",
  tags: ["Sending"],
  responses: {
    200: {
      description: "Generated document",
      headers: {
        "X-Recommand-Warning": { schema: { type: "string" }, description: "A supplied PDF was replaced, or was used instead of the template." },
      },
      content: {
        "application/json": { schema: zodResolver(z.union([generateResponse, pdfResponse])) },
        "application/xml": { schema: { type: "string" } },
        "application/pdf": { schema: { type: "string", format: "binary" } },
      },
    },
    ...describeErrorResponse(406, "Requested response media type is unavailable for this format"),
    ...describeErrorResponse(422, "Unable to verify the generated PDF"),
    ...describeErrorResponse(503, "Document validation or PDF generation temporarily unavailable"),
    ...describeValidationErrorResponse(
      "Invalid document data provided, or the generated document failed validation",
    ),
  },
});

async function generatePdf(options: {
  input: SendingInput;
  kind: "visual" | "hybrid" | "container";
  company: Company;
  senderAddress: string;
  recipientAddress: string | null;
  documentId: string;
  isPlayground: boolean;
  recipientCapabilities: RecipientCapabilities | null;
  language: DocumentLanguage;
}) {
  const { input, documentId } = options;
  if (options.kind === "container") {
    const prepared = await prepareJsonDocument({
      ...options,
      structuredEmailTo: options.recipientAddress ? undefined : [],
    });
    assertSendingSupported({
      docTypeId: prepared.docTypeId,
      processId: prepared.processId,
      company: options.company,
      isPlayground: options.isPlayground,
    });
    await validateDocument(prepared.xml, prepared.docTypeId);
    const { content } = prepared.originalPayload!;
    return {
      bytes: content,
      filename: prepared.containerFilename!,
      xml: prepared.xml,
      warnings: prepared.warnings ?? [],
      network: { doctypeId: prepared.docTypeId, processId: prepared.processId },
    };
  }
  if (options.kind === "hybrid") {
    const { pdf, filename, prepared, warnings } = await buildHybridInvoice({
      ...options,
      type: input.documentType,
      parsed: hybridInvoiceSource(input, options.company),
      filename: input.pdfGeneration?.filename,
      template: input.pdfGeneration?.template,
    });
    return { bytes: pdf, filename, xml: prepared.xml, warnings, network: undefined };
  }

  const type = getDocumentType(input.documentType);
  if (!type?.pdfGeneration) {
    throw new SendingFailure("PDF output is unavailable for this document type.", 400);
  }
  const prepared = await prepareJsonDocument({
    ...options,
    recipientCapabilities: null,
    input: { ...input, pdfGeneration: undefined },
    recipientAddress: null,
    wrapContainer: false,
  });
  const bytes = await renderPdfBytes(
    await documentRenderContext(documentId, options.language),
    type,
    prepared.parsed,
    input.pdfGeneration?.template,
  );
  const filename = pdfFilename(input.pdfGeneration?.filename || type.generateFilename(prepared.parsed));
  return { bytes, filename, xml: undefined, warnings: [], network: undefined };
}

async function generateImplementation(c: GenerateContext) {
  try {
    const { format, ...request } = c.req.valid("json");
    const company = c.var.company;
    const team = c.var.team;
    const isPlayground = team.isPlayground ?? false;
    const selection = selectOutput({ ...request, format, company, isPlayground, operation: "generate" });
    const codec = selection.kind === "structured" ? selection.codec : undefined;
    // A profile that travels in a container, French Factur-X, is generated as the file
    // send would transmit, not as the XML inside it.
    const container = codec?.container;
    const wantsPdf = selection.kind === "visual" || selection.kind === "hybrid" || !!container;
    if ((selection.kind === "automatic" || codec) && !request.recipient?.trim()) {
      if (!codec) invalidSelection("recipient", "A Peppol recipient is required for automatic selection.");
      if (!getDocumentType(request.documentType)?.email?.isEmailDeliverySupported) {
        invalidSelection("recipient", "Provide a Peppol recipient for this document type.");
      }
    }

    const mediaType = wantsPdf ? "application/pdf" : "application/xml";
    const responseType = accepts(c, {
      header: "Accept",
      supports: ["application/json", mediaType],
      default: "application/json",
      match(ranges, { supports }) {
        const candidates = supports.map((type) => {
          const matches = [type, "application/*", "*/*"];
          const best = matches.map((pattern) => ranges.find((r) => r.type.toLowerCase() === pattern))
            .find((range) => range !== undefined);
          return {
            type,
            q: best?.q ?? 0,
            specificity: best ? matches.indexOf(best.type.toLowerCase()) : matches.length,
            position: best ? ranges.indexOf(best) : -1,
          };
        });
        if (!format && !request.documentProfile && candidates.every(({ position }) => position === -1) &&
            !ranges.some((range) => range.type.toLowerCase() === "application/pdf")) {
          return "application/json";
        }
        return candidates.filter(({ q }) => q > 0)
          .sort((a, b) => b.q - a.q || a.specificity - b.specificity || a.position - b.position)[0]?.type ?? "";
      },
    });
    if (!responseType) {
      return c.json(actionFailure("Request " + mediaType + " or application/json for this format."), 406);
    }
    c.header("Vary", "Accept", { append: true });
    const input = {
      ...request,
      recipient: request.recipient?.trim() || null,
      doctypeId: codec?.peppol.docTypeId ?? request.doctypeId,
    };
    const useTestNetwork = team.useTestNetwork ?? false;
    const recipientAddress = normalizePeppolAddress(input.recipient);
    const senderIdentifier = await getSendingCompanyIdentifier(company, recipientAddress);
    const senderAddress = `${senderIdentifier.scheme}:${senderIdentifier.identifier}`;
    const documentId = `draft_${ulid()}`;
    const language = await resolveDocumentLanguage({ requested: input.language, teamId: team.id });

    // The same lookup the send endpoint does, so the document comes back written as
    // the format and process the recipient would have received it in rather than as
    // the first one the registry declares. A caller that names both identifiers, or a
    // profile with only one process, leaves nothing to decide and is taken at its word,
    // so the request is skipped. The lookup only chooses here: a recipient it cannot
    // find, or finds nothing usable on, falls back to the default rather than failing.
    const leftToDecide = codec
      ? !input.processId && codec.peppol.supportedProcessIds.length > 1
      : !input.doctypeId || !input.processId;
    const recipientCapabilities =
      !wantsPdf || container
        ? recipientAddress !== null && leftToDecide
          ? await getRecipientCapabilities({
              recipientAddress,
              isPlayground,
              useTestNetwork,
              teamId: team.id,
            })
          : null
        : null;

    if (wantsPdf) {
      const { bytes, filename, xml, warnings, network } = await generatePdf({
        input, company, senderAddress, recipientAddress, documentId, isPlayground, recipientCapabilities, language,
        kind: container ? "container" : selection.kind === "hybrid" ? "hybrid" : "visual",
      });
      c.header("Cache-Control", "no-store");
      if (warnings.length) c.header("X-Recommand-Warning", warnings.join(" "));
      if (responseType === "application/json") {
        return c.json(actionSuccess({
          documentType: input.documentType,
          format: "pdf" as const,
          documentProfile: request.documentProfile ?? null,
          file: { filename, mimeType: "application/pdf", content: bytes.toString("base64") },
          ...(xml && { xml }),
          ...network,
          ...(warnings.length && { warnings }),
        }));
      }
      c.header("Content-Type", "application/pdf");
      c.header("Content-Disposition", contentDisposition(filename));
      return c.body(new Uint8Array(bytes));
    }

    const prepared = await prepareJsonDocument({
      input,
      company,
      senderAddress,
      recipientAddress,
      documentId,
      language,
      wrapContainer: false,
      structuredEmailTo: codec && !recipientAddress ? [] : undefined,
      isPlayground,
      recipientCapabilities,
    });

    // The guard sending applies to the company's own setup: a French regulated
    // combination this company cannot send is not one to write a document for either.
    assertSendingSupported({
      docTypeId: prepared.docTypeId,
      processId: prepared.processId,
      company,
      isPlayground,
    });

    // A routing failure is deliberately not an error here, and neither is a recipient
    // that could not be looked up at all. Whether the recipient can take delivery is
    // the Verify Document Support endpoint's question: answering half of it would be
    // worse than leaving it there, since an address registered on the network for
    // nothing usable is the rarer case, and the unregistered address it would still
    // let through is the common one.
    //
    // The same validation the send endpoint runs, so a document that comes back is one
    // the network would accept, whoever it is eventually addressed to.
    await validateDocument(prepared.xml, prepared.docTypeId);

    if (responseType !== "application/json") {
      c.header("Content-Type", "application/xml; charset=utf-8");
      return c.body(prepared.xml);
    }

    const actual = getPeppolCodecByDocTypeId(prepared.docTypeId);
    const id = actual && getDocumentProfileId(actual);
    const profile = id && getDocumentProfile(id);
    if (!profile) throw new Error("Missing document profile for generated XML.");
    const innerCii = profile.format === "pdf";
    return c.json(
      actionSuccess({
        format: innerCii ? "cii" : profile.format,
        documentProfile: innerCii ? null : id ?? null,
        xml: prepared.xml,
        documentType: prepared.type,
        doctypeId: prepared.docTypeId,
        processId: prepared.processId,
      }),
    );
  } catch (error) {
    if (error instanceof SendingFailure) {
      return c.json(
        typeof error.payload === "string"
          ? actionFailure(error.payload)
          : actionFailure(error.payload),
        error.status,
      );
    }

    console.error(error);
    return c.json(
      actionFailure(
        error instanceof Error ? error.message : "Failed to generate document",
      ),
      400,
    );
  }
}

const generateDocument = server.post(
  "/:companyId/generate",
  requireIntegrationSupportedCompanyAccess(),
  requireTransactionEntitlement(),
  requirePermission("exchange.documents.generate"),
  routeDescription,
  zodValidator("param", generateParamSchema),
  zodValidator("json", generateSchema),
  generateImplementation,
);

export type GenerateDocument = typeof generateDocument;

export default server;
