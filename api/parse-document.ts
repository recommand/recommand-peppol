import { describeErrorResponse } from "@core/lib/api-docs";
import { validateXmlDocument } from "@peppol/data/validation/client";
import { validationResponse } from "@peppol/types/validation";
import {
  requireIntegrationSupportedCompanyAccess,
  requirePermission,
  requireTransactionEntitlement,
} from "@peppol/utils/auth-middleware";
import { creditNoteSchema } from "@peppol/utils/parsing/creditnote/schemas";
import { despatchAdviceSchema } from "@peppol/utils/parsing/despatch-advice/schemas";
import { franceCdarSchema } from "@peppol/utils/parsing/france-cdar/schemas";
import { invoiceResponseSchema } from "@peppol/utils/parsing/invoice-response/schemas";
import { invoiceSchema } from "@peppol/utils/parsing/invoice/schemas";
import { messageLevelResponseSchema } from "@peppol/utils/parsing/message-level-response/schemas";
import { orderSchema } from "@peppol/utils/parsing/order/schemas";
import { orderResponseSchema } from "@peppol/utils/parsing/order-response/schemas";
import { selfBillingInvoiceSchema } from "@peppol/utils/parsing/self-billing-invoice/schemas";
import { selfBillingCreditNoteSchema } from "@peppol/utils/parsing/self-billing-creditnote/schemas";
import { documentTypeProfileSchema } from "@peppol/utils/type-repository/document-profiles/schema";
import type { DocumentType } from "@peppol/utils/parsing/send-document";
import { parseStructuredDocument } from "@peppol/utils/pipelines/parsing/parse";
import { MAX_FILE_BYTES, MAX_FORM_BYTES } from "@peppol/utils/pipelines/parsing/limits";
import {
  ParseFailure,
  documentErrorCodes,
  uploadErrors,
} from "@peppol/utils/pipelines/parsing/errors";
import { Server } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { zodResolver, zodValidator } from "@recommand/lib/zod-validator";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { describeRoute } from "hono-openapi";
import { z } from "zod";

const server = new Server();

const result = z.object({
  success: z.literal(true),
  format: z.enum(["ubl", "cii", "cdar", "pdf"]).openapi({ ref: "ParsedDocumentFormat" }),
  validation: validationResponse,
});
// Each document type lists the profiles it can be read as.
const parsedProfile = (type: DocumentType) =>
  documentTypeProfileSchema("parse", type).nullable().openapi({
    description:
      "The identified profile, or null for a PDF with generic EN 16931 CII and no confirmed hybrid profile.",
  });
const parseResponse = z.discriminatedUnion("documentType", [
  result.extend({
    documentType: z.literal("invoice"),
    documentProfile: parsedProfile("invoice"),
    document: invoiceSchema,
  }).openapi({ ref: "InvoiceParseResponse" }),
  result.extend({
    documentType: z.literal("creditNote"),
    documentProfile: parsedProfile("creditNote"),
    document: creditNoteSchema,
  }).openapi({ ref: "CreditNoteParseResponse" }),
  result.extend({
    documentType: z.literal("selfBillingInvoice"),
    documentProfile: parsedProfile("selfBillingInvoice"),
    document: selfBillingInvoiceSchema,
  }).openapi({ ref: "SelfBillingInvoiceParseResponse" }),
  result.extend({
    documentType: z.literal("selfBillingCreditNote"),
    documentProfile: parsedProfile("selfBillingCreditNote"),
    document: selfBillingCreditNoteSchema,
  }).openapi({ ref: "SelfBillingCreditNoteParseResponse" }),
  result.extend({
    documentType: z.literal("invoiceResponse"),
    documentProfile: parsedProfile("invoiceResponse"),
    document: invoiceResponseSchema,
  }).openapi({ ref: "InvoiceResponseParseResponse" }),
  result.extend({
    documentType: z.literal("messageLevelResponse"),
    documentProfile: parsedProfile("messageLevelResponse"),
    document: messageLevelResponseSchema,
  }).openapi({ ref: "MessageLevelResponseParseResponse" }),
  result.extend({
    documentType: z.literal("frenchInvoicingCdar"),
    documentProfile: parsedProfile("frenchInvoicingCdar"),
    document: franceCdarSchema,
  }).openapi({ ref: "FrenchInvoicingCdarParseResponse" }),
  result.extend({
    documentType: z.literal("order"),
    documentProfile: parsedProfile("order"),
    document: orderSchema,
  }).openapi({ ref: "OrderParseResponse" }),
  result.extend({
    documentType: z.literal("orderResponse"),
    documentProfile: parsedProfile("orderResponse"),
    document: orderResponseSchema,
  }).openapi({ ref: "OrderResponseParseResponse" }),
  result.extend({
    documentType: z.literal("despatchAdvice"),
    documentProfile: parsedProfile("despatchAdvice"),
    document: despatchAdviceSchema,
  }).openapi({ ref: "DespatchAdviceParseResponse" }),
]).openapi({ ref: "ParseResponse" });

const parseErrorBody = z
  .object({
    code: z.enum(documentErrorCodes).openapi({
      description: "Why the document could not be parsed.",
      ref: "ParseErrorCode",
    }),
  })
  .openapi({ ref: "ParseErrorResponse" });

type UploadStatus = keyof typeof uploadErrors;

// Named by code rather than by status, since a 400 and a 415 answer with the same body
const uploadErrorComponents = {
  file_too_large: "FileTooLargeErrorResponse",
  invalid_upload: "InvalidUploadErrorResponse",
} as const satisfies Record<(typeof uploadErrors)[UploadStatus]["code"], string>;

function describeUploadError(status: UploadStatus) {
  const { code, message } = uploadErrors[status];
  return describeErrorResponse(
    status,
    message,
    z.object({ code: z.literal(code) }).openapi({ ref: uploadErrorComponents[code] }),
  );
}

function uploadFailure(c: Context, status: UploadStatus) {
  const { code, message } = uploadErrors[status];
  return c.json({ ...actionFailure(message), code }, status);
}

const routeDescription = describeRoute({
  operationId: "parse",
  summary: "Parse Document",
  tags: ["Documents"],
  description:
    "Convert one structured document to v1 JSON without sending or storing it. Upload UTF-8 XML for an invoice or credit note in Peppol BIS Billing 3.0 UBL, BIS Self-Billing 3.0, SI-UBL 2.0, XRechnung 3.0 UBL or CII, EN 16931 UBL or CII, or French EXTENDED-CTC-FR UBL or CII, a Peppol Invoice Response 3 or Message Level Response 3, a Peppol BIS Order 3, Order Response 3 or Despatch Advice 3, or a French CDAR lifecycle status. A UBL document must name its specification in exactly one `CustomizationID`. That is how an Invoice Response and a Message Level Response, which share the `ApplicationResponse` root, are told apart. A CDAR must be the document root and declare the guideline `urn.cpro.gouv.fr:1p0:CDV:invoice` or `urn.cpro.gouv.fr:1p0:CDV:messageCDV`. Other declarations return 422 with `unsupported_format`. A plain `urn:cen.eu:en16931:2017` declaration is read as generic EN 16931 (`en16931-ubl` or `en16931-cii`), never as French CIUS. A file carries no transport process, so a French invoice or credit note is returned without `countrySpecific.businessProcess`, and a CDAR has `businessProcess` only when the file states it. PDF uploads must contain one EN 16931 CII document. Matching ZUGFeRD or Factur-X metadata identifies the hybrid profile. The upload limit is 25 MiB, plus 64 KiB for the multipart envelope. A PDF may have up to 32 attachments. Extracted attachments and XMP metadata together may use up to 25 MiB. XML must be UTF-8 without a DTD, with at most 250,000 elements and 128 levels of nesting. Validation covers only the structured XML. PDF/A conformance and agreement with the visible layout remain unchecked. Check `validation.result` even on success. Requires `exchange.documents.generate`.",
  requestBody: {
    required: true,
    content: {
      "multipart/form-data": {
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["file"],
          properties: {
            file: {
              type: "string",
              format: "binary",
              description: "One XML file or hybrid PDF up to 25 MiB.",
            },
          },
        },
      },
    },
  },
  responses: {
    200: {
      description: "The parsed business data and the outcome of XML validation.",
      content: { "application/json": { schema: zodResolver(parseResponse) } },
    },
    ...describeUploadError(400),
    ...describeErrorResponse(403, "Access denied"),
    ...describeErrorResponse(404, "Company or team not found"),
    ...describeUploadError(413),
    ...describeUploadError(415),
    ...describeErrorResponse(422, "Could not parse the supplied document.", parseErrorBody),
  },
});

function readFile(form: FormData) {
  const file = form.get("file");
  return file instanceof File && file.size > 0 && Array.from(form.keys()).length === 1
    ? file
    : null;
}

const parseDocument = server.post(
  "/:companyId/parse",
  requireIntegrationSupportedCompanyAccess(),
  requireTransactionEntitlement(),
  requirePermission("exchange.documents.generate"),
  routeDescription,
  zodValidator(
    "param",
    z.object({
      companyId: z.string().openapi({ description: "The company authorizing this request." }),
    }),
  ),
  bodyLimit({
    maxSize: MAX_FORM_BYTES,
    onError: (c) => uploadFailure(c, 413),
  }),
  async (c) => {
    const mediaType = c.req.header("content-type")?.split(";")[0].trim().toLowerCase();
    if (mediaType !== "multipart/form-data") return uploadFailure(c, 415);
    const file = await c.req
      .formData()
      .then(readFile)
      .catch(() => null);
    if (!file) return uploadFailure(c, 400);
    if (file.size > MAX_FILE_BYTES) return uploadFailure(c, 413);

    try {
      const { documentType, format, documentProfile, document, xml, validationProfile } =
        await parseStructuredDocument(new Uint8Array(await file.arrayBuffer()));
      const validation = await validateXmlDocument(xml, {
        profile: validationProfile,
      });
      c.header("Cache-Control", "no-store");
      return c.json(
        actionSuccess({
          documentType,
          documentProfile,
          format,
          document,
          validation,
        }),
      );
    } catch (error) {
      if (!(error instanceof ParseFailure)) throw error;
      return c.json({ ...actionFailure(error.message), code: error.code }, error.status);
    }
  },
);

export type ParseDocument = typeof parseDocument;
export default server;
