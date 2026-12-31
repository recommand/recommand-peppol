import { documentTypeProfileSchema, profileSchema } from "@peppol/utils/type-repository/document-profiles/schema";
import { documentLanguageSchema } from "@peppol/utils/document-language";
import { z } from "zod";
import "zod-openapi/extend";
import { creditNoteDocumentType } from "@peppol/utils/type-repository/document-types/creditNote";
import { frenchInvoicingCdarDocumentType } from "@peppol/utils/type-repository/document-types/frenchInvoicingCdar";
import { invoiceDocumentType } from "@peppol/utils/type-repository/document-types/invoice";
import { invoiceResponseDocumentType } from "@peppol/utils/type-repository/document-types/invoiceResponse";
import { messageLevelResponseDocumentType } from "@peppol/utils/type-repository/document-types/messageLevelResponse";
import { selfBillingCreditNoteDocumentType } from "@peppol/utils/type-repository/document-types/selfBillingCreditNote";
import { selfBillingInvoiceDocumentType } from "@peppol/utils/type-repository/document-types/selfBillingInvoice";

export const DocumentType = {
  INVOICE: "invoice",
  CREDIT_NOTE: "creditNote",
  SELF_BILLING_INVOICE: "selfBillingInvoice",
  SELF_BILLING_CREDIT_NOTE: "selfBillingCreditNote",
  MESSAGE_LEVEL_RESPONSE: "messageLevelResponse",
  INVOICE_RESPONSE: "invoiceResponse",
  FRENCH_INVOICING_CDAR: "frenchInvoicingCdar",
  XML: "xml",
} as const;

export const documentTypeSchema = z
  .enum([
    DocumentType.INVOICE,
    DocumentType.CREDIT_NOTE,
    DocumentType.SELF_BILLING_INVOICE,
    DocumentType.SELF_BILLING_CREDIT_NOTE,
    DocumentType.MESSAGE_LEVEL_RESPONSE,
    DocumentType.INVOICE_RESPONSE,
    DocumentType.FRENCH_INVOICING_CDAR,
    DocumentType.XML,
  ])
  .openapi({
    description: "The type of document.",
    examples: [DocumentType.INVOICE],
  });

export type DocumentType = (typeof DocumentType)[keyof typeof DocumentType];

const sendXmlSchema = z.string().openapi({
  ref: "XML",
  title: "XML",
  description:
    "A complete Peppol UBL or CII document as a string. Set `doctypeId` yourself when it cannot be detected. The sender and receiver endpoints of a Peppol BIS Billing or Self-Billing invoice or credit note have to name the company and the `recipient` (rules BR-SBDH-1 to BR-SBDH-4). The document is refused with a 400 when its receiver endpoint is not a valid identifier under its scheme, or its sender endpoint is another company's VAT or enterprise number.",
});

/**
 * What each document type the send API accepts is called and how its payload is
 * parsed, taken from the document type registry so a request is validated
 * against the very schema the sending pipeline will preprocess it with. Raw XML
 * has no registry entry: it is passed through rather than parsed as a document.
 *
 * `translatableTitle` doubles as the OpenAPI title of the request variant, which
 * is what API reference tools label a `oneOf` entry by; without one they fall
 * back to the bare type ("object").
 *
 * Entries are imported one by one on purpose. The registry index types them as
 * `AnyDocumentType`, which widens every schema to `z.ZodSchema` and would silently
 * turn the parsed document into `any`.
 */
const documentRequestTypes = {
  [DocumentType.INVOICE]: invoiceDocumentType,
  [DocumentType.CREDIT_NOTE]: creditNoteDocumentType,
  [DocumentType.SELF_BILLING_INVOICE]: selfBillingInvoiceDocumentType,
  [DocumentType.SELF_BILLING_CREDIT_NOTE]: selfBillingCreditNoteDocumentType,
  [DocumentType.MESSAGE_LEVEL_RESPONSE]: messageLevelResponseDocumentType,
  [DocumentType.INVOICE_RESPONSE]: invoiceResponseDocumentType,
  [DocumentType.FRENCH_INVOICING_CDAR]: frenchInvoicingCdarDocumentType,
  [DocumentType.XML]: { sendSchema: sendXmlSchema, translatableTitle: "XML" },
} as const satisfies Record<
  DocumentType,
  { sendSchema: z.ZodTypeAny; translatableTitle: string }
>;

/** The schema a send request's `document` has for a document type. */
export const documentSendSchema = (type: DocumentType) => documentRequestTypes[type].sendSchema;

type DocumentRequestVariant<
  Base extends z.ZodRawShape,
  T extends DocumentType,
> = T extends DocumentType
  ? z.ZodObject<
      Base & {
        documentType: z.ZodLiteral<T>;
        document: (typeof documentRequestTypes)[T]["sendSchema"];
      }
    >
  : never;

const componentPrefix = (type: DocumentType) =>
  type === DocumentType.XML ? "XML" : `${type[0].toUpperCase()}${type.slice(1)}`;

/**
 * Pairs `base` with one variant per document type, discriminated on
 * `documentType`. Zod then validates the document against the single schema the
 * caller asked for, and the OpenAPI spec documents which body belongs to which
 * document type.
 *
 * Each variant is a component named after its document type and `componentSuffix`,
 * such as `InvoiceGenerateRequest`. A variant written out inline would leave its
 * name to each client generator, which derives one from whatever the schema
 * happens to contain and so renames it when the schema changes.
 */
export function documentRequestSchema<
  Base extends z.ZodRawShape,
  Types extends readonly DocumentType[],
>(
  base: Base,
  types: Types,
  componentSuffix: string,
  /**
   * Fields of `base` a document type documents differently, such as its own profiles,
   * or `undefined` for a field it doesn't take.
   */
  perType?: (type: Types[number]) => Partial<Base>,
) {
  const variants = types.map((type) =>
    z
      .object({
        ...Object.fromEntries(
          Object.entries({ ...base, ...perType?.(type) }).filter(([, field]) => field !== undefined),
        ),
        documentType: z.literal(type).openapi({
          description: "The type of document.",
          examples: [type],
        }),
        document: documentRequestTypes[type].sendSchema,
      })
      .openapi({
        ref: `${componentPrefix(type)}${componentSuffix}`,
        title: documentRequestTypes[type].translatableTitle,
      }),
  ) as unknown as [
    DocumentRequestVariant<Base, Types[number]>,
    ...DocumentRequestVariant<Base, Types[number]>[],
  ];

  return z.discriminatedUnion("documentType", variants);
}

export const peppolProfileSchema = profileSchema("peppolSend").openapi({ ref: "PeppolDocumentProfile" });
export const generationProfileSchema = profileSchema("generate").openapi({ ref: "GenerationDocumentProfile" });
const emailProfileSchema = profileSchema("emailOnly").openapi({ ref: "EmailDocumentProfile" });

export const visualPdfSchema = z.literal("pdf").optional().openapi({
  description: "Render a visual PDF for a JSON billing document. Email keeps supporting attachments and reuses a PDF generated by pdfGeneration. Omit documentProfile when using this option.",
});

export const customPdfTemplatesGuide = "https://docs.recommand.eu/docs/custom-pdf-templates";

/** Leaves room for an embedded logo and fonts, which make up most of a template. */
export const MAX_PDF_TEMPLATE_LENGTH = 2_000_000;

/** Says that a file has the layout of the PDF the sender supplied, although the request also brought a template. */
export const TEMPLATE_NOT_USED_WARNING =
  "The custom template was not used for the Factur-X / ZUGFeRD PDF, which has the layout of the PDF you supplied.";

export const documentProfilesGuide = "https://docs.recommand.eu/docs/document-profiles";

const peppolProfileDescription =
  `Require this profile for the Peppol recipient. Omit for automatic selection. Cannot be combined with doctypeId. See ${documentProfilesGuide}.`;

export const pdfGenerationSchema = z.object({
  enabled: z.boolean().default(false).openapi({
    description:
      "Whether to generate a PDF of the document and include it as an embedded attachment.",
  }),
  filename: z
    .string()
    .refine((name) => !name.includes("/") && !name.includes("\\"), {
      message: "Filename must not include path separators.",
    })
    .optional()
    .openapi({
      description:
        "Optional filename to use for the generated PDF attachment. Defaults to a filename derived from the document number (e.g. invoice-001.pdf).",
      examples: ["INV-2024-001.pdf"],
    }),
  template: z
    .string()
    .min(1)
    .max(MAX_PDF_TEMPLATE_LENGTH, {
      message: `The template is larger than ${MAX_PDF_TEMPLATE_LENGTH.toLocaleString("en-US")} characters.`,
    })
    .optional()
    .openapi({
      description:
        `Your own layout for the generated PDF: an HTML page with Mustache tags, given the same data as the built-in layout. Embed images and fonts as data: URLs. A template with scripts, event handlers or anything it would have to load is refused, as is one that can't be rendered, and nothing is sent. It is also the layout of a Factur-X / ZUGFeRD PDF, unless the document has a PDF attachment: that is then the layout, and the response has a warning. The template itself is not stored. See ${customPdfTemplatesGuide}.`,
      examples: ["<html><body><h1>{{documentTypeLabel}} {{documentNumber}}</h1></body></html>"],
    }),
});

export const sendDocumentBaseShape = {
  documentProfile: peppolProfileSchema.optional().openapi({
    description: peppolProfileDescription,
  }),
  recipient: z.string().nullable().openapi({
    description:
      "The Peppol address of the recipient. If null, the document will be sent via email only (requires `email.to`). With JSON input and no email selection, the email contains the attachments alone unless `doctypeId` is set. In that case the email also includes the validated XML. In a document written this way, the receiving party's electronic address is its enterprise number under `enterpriseNumberScheme`, else its VAT number, else the first address in `email.to`; Peppol BIS does not accept an email address there and needs one of the numbers. A raw XML document is never rewritten: it is validated and attached exactly as given, with the electronic addresses it states, and must be an invoice, credit note, self-billing invoice or self-billing credit note. French regulated documents cannot be delivered by email only. A recipient the Peppol network says is not registered is not attempted: the Peppol delivery fails with `recipient_not_found` and email delivery, if configured, applies.",
    examples: ["0208:987654321"],
  }),
  email: z
    .object({
      documentProfile: emailProfileSchema.optional().openapi({
        description: "Choose an independent email attachment profile for JSON billing documents. Use factur-x-en16931 for a verified Factur-X / ZUGFeRD PDF. Omit both selectors to keep the default attachments.",
      }),
      format: visualPdfSchema,
      when: z
        .enum(["always", "on_peppol_failure"])
        .default("on_peppol_failure")
        .openapi({
          description: "When to send the email. `always` sends it with the Peppol transmission. `on_peppol_failure` sends it when the Peppol transmission is refused at send time, or when the access point reports afterwards that it failed; in that second case the email goes out at that moment and appears as email deliveries on the document, announced by a `document.delivery_status_changed` event. If the Peppol recipient is null, email is the only channel and is always sent.",
        }),
      to: z.array(z.string()).openapi({
        description: "The email addresses to send the document to. In a playground, only the verified addresses of the team's members receive the email; it is simulated for any other address.",
        examples: [["support@recommand.eu"]],
      }),
      subject: z.string().optional().openapi({
        description:
          "The subject of the email. If not provided, the subject will be autogenerated based on the document type, in the document's `language`.",
        examples: ["Invoice SI-001"],
      }),
      htmlBody: z.string().optional().openapi({
        description:
          "The HTML body of the email. If not provided, the body will be autogenerated based on the document type, in the document's `language`.",
        examples: ["Dear customer, you can find your invoice attached."],
      }),
      replyTo: z.string().email().optional().openapi({
        description:
          "The address a reply to the email goes to. If not provided, replies go to the email address of the document's issuer as the document states it (the seller, or the buyer for self-billing documents). Without either, replies go to Recommand's sending address, which is not monitored.",
        examples: ["billing@example.com"],
      }),
    })
    .optional()
    .openapi({
      ref: "Email",
      description:
        "Email delivery options. When a Peppol recipient is provided, email is optional and you can choose to always send the email, or only when Peppol delivery fails, whether that is refused at send time or reported later by the access point. When the Peppol recipient is null, email becomes the primary delivery method and `email.to` is required. Without an explicit email selection every email carries the document's attachments, and the document as XML whenever one was written or given: always for a Peppol recipient, and for a null recipient when `doctypeId` is set or the document is raw XML. Each email counts towards your document quota at the moment it is sent.",
    }),
  language: documentLanguageSchema.optional().openapi({
    description:
      "The language of the generated PDF and of the default email subject and body: `en`, `nl`, `fr` or `de`. It covers the labels, code names, dates and amounts. The text you provide, such as line descriptions and notes, and the XML are not translated. Defaults to the team's language, and is kept with a sent document.",
    examples: ["nl"],
  }),
  pdfGeneration: pdfGenerationSchema
    .optional()
    .openapi({
      ref: "PDFGeneration",
      description:
        "Optionally generate a PDF of the document and include it as an embedded attachment (also included in email attachments when email sending is enabled). Not supported for message level responses, French Invoicing CDAR messages, or raw XML documents.",
    }),
  doctypeId: z.string().optional().openapi({
    description:
      "The document type identifier. For JSON documents it is selected automatically: the recipient is looked up and the document is sent as the first format, in our order of preference, the recipient is registered to receive it in, falling back to the standard Peppol BIS 3 UBL document type for the selected documentType. For raw XML documents it can be detected automatically where supported.",
    examples: [
      "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1",
    ],
  }),
  processId: z.string().optional().openapi({
    description:
      "Optional process identifier override. It is detected automatically for supported JSON and XML document types. For JSON documents the process the recipient is registered for is preferred, as far as the document itself leaves the choice open.",
    examples: ["urn:fdc:peppol.eu:2017:poacc:billing:01:1.0"],
  }),
} as const;

const sendRequest = documentRequestSchema(
  sendDocumentBaseShape,
  documentTypeSchema.options,
  "SendDocumentRequest",
  // Raw XML already is one format and can't be converted to another profile, so its
  // variant leaves the field out. A request that sets one anyway is refused below.
  (type) => type === DocumentType.XML ? { documentProfile: undefined } : {
    documentProfile: documentTypeProfileSchema("peppolSend", type)
      .optional()
      .openapi({ description: peppolProfileDescription }),
  },
);

export const sendDocumentSchema = z.preprocess((value, ctx) => {
  if (value && typeof value === "object" && "format" in value) {
    ctx.addIssue({ code: "custom", path: ["format"], message: "Use documentProfile for Peppol or email.format for a visual PDF." });
  }

  if (
    value &&
    typeof value === "object" &&
    "documentType" in value &&
    value.documentType === DocumentType.XML &&
    "documentProfile" in value &&
    value.documentProfile !== undefined
  ) {
    ctx.addIssue({ code: "custom", path: ["documentProfile"], message: "Raw XML cannot be converted to another profile." });
  }
  return value;
}, sendRequest) as z.ZodEffects<typeof sendRequest, z.output<typeof sendRequest>, z.input<typeof sendRequest>>;

export type SendDocument = z.infer<typeof sendDocumentSchema>;
