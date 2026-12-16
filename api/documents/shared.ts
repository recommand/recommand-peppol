import { openEnum } from "@core/lib/api-docs";
import { z } from "zod";
import "zod-openapi/extend";
import { invoiceSchema } from "@peppol/utils/parsing/invoice/schemas";
import { selfBillingCreditNoteSchema } from "@peppol/utils/parsing/self-billing-creditnote/schemas";
import { selfBillingInvoiceSchema } from "@peppol/utils/parsing/self-billing-invoice/schemas";
import { creditNoteSchema } from "@peppol/utils/parsing/creditnote/schemas";
import { messageLevelResponseSchema } from "@peppol/utils/parsing/message-level-response/schemas";
import { invoiceResponseSchema } from "@peppol/utils/parsing/invoice-response/schemas";
import { franceCdarSchema } from "@peppol/utils/parsing/france-cdar/schemas";
import { frenchB2CReportSchema } from "@peppol/utils/parsing/b2c-reporting/france";
import { storedFrenchB2BiReportSchema } from "@peppol/utils/parsing/b2bi-reporting/france";
import { labelSummaryResponse } from "@peppol/api/labels/shared";
import { validationResponse } from "@peppol/types/validation";
import { STORED_DOCUMENT_TYPE_KEYS } from "@peppol/utils/type-repository/document-types/keys";
import {
    deliveryChannels,
    deliveryFailureCategories,
    deliveryStatuses,
    zodFrReportingStatuses,
} from "@peppol/db/schema";

export const transmittedDocumentTypeSchema = z.enum(STORED_DOCUMENT_TYPE_KEYS).openapi({
    description: "The kind of document that was transmitted.",
    ref: "DocumentType",
});

export const documentDirectionSchema = z.enum(["incoming", "outgoing"]).openapi({
    description: "Whether a document was received by a company (`incoming`) or sent by it (`outgoing`).",
    examples: ["incoming"],
    ref: "DocumentDirection",
});

export const pdfGenerationModeSchema = z
    .enum(["never", "always", "when_no_pdf_attachment"])
    .openapi({
        description:
            "When a download package includes a generated PDF: `never`, `always`, or `when_no_pdf_attachment` to add one only when the document carries no PDF of its own.",
        examples: ["never"],
        ref: "PDFGenerationMode",
    });

export const exportOutputTypeSchema = z.enum(["flat", "nested"]).openapi({
    description: "How an export archive is laid out: `flat` puts every XML in the root, `nested` keeps each document's package structure.",
    examples: ["nested"],
    ref: "ExportOutputType",
});

export const frenchReportingStatusResponse = z.object({
    reportingStatus: openEnum(zodFrReportingStatuses).openapi({
        description: "`accepted`: on file, inside its reporting period. `pending_rectificative`: arrived after the period was filed and will be carried by a corrective filing. `filed` / `filed_rectificative`: carried on a filing transmitted to the tax administration; not final until `outcomeCode` is `300`, see `final`. `superseded`: replaced by a correction or cancelled. `rejected`: refused by the tax administration; see `outcomeCode`.",
    }),
    final: z.boolean().openapi({
        description: "True once nothing more will be heard about the report: `filed` or `filed_rectificative` with `outcomeCode` `300`, `superseded`, or `rejected`. A filed report whose outcome is still empty or `500` is not final and keeps being refreshed.",
    }),
    receivedAt: z.string().datetime().nullable().openapi({ description: "When the report reached the reporting service." }),
    periodStart: z.string().nullable().openapi({ description: "First day of the reporting period the report belongs to." }),
    periodEnd: z.string().nullable().openapi({ description: "Last day of the reporting period; the cutoff for on-time filing." }),
    submissionId: z.string().nullable().openapi({ description: "The period filing the report was carried on, once assembled." }),
    outcomeCode: z.string().nullable().openapi({ description: "The tax administration's outcome code for the filing the report is carried on. It moves independently of `reportingStatus`: empty at first, then `500` while the deposit is being processed, then `300` once it is accepted. `501` means the deposit was refused and has to be resolved with support. A filed report is final only with `300`." }),
    outcomeAt: z.string().datetime().nullable().openapi({ description: "When the tax administration returned its outcome." }),
    checkedAt: z.string().datetime().nullable().openapi({ description: "When the status was last refreshed from the reporting service." }),
    simulated: z.boolean().openapi({ description: "True for playground and test-network reports, which are recorded but never filed." }),
}).openapi({ ref: "FrenchReportingStatus" });

export const deliveryStatusSchema = z.enum(deliveryStatuses).openapi({
    description: "`pending`: the channel accepted the document and has not confirmed arrival. `delivered`: the channel confirmed arrival; for Peppol the recipient's access point acknowledged the document, for email the recipient's mail server accepted the message. `failed`: the document did not arrive; for email the message bounced or was refused.",
    ref: "DeliveryStatus",
});

export const deliveryStatusResponse = deliveryStatusSchema.nullable().openapi({
    description: "Whether the document reached its recipient, summarised over its deliveries: `delivered` when at least one delivery was confirmed, `failed` when every delivery failed, `pending` while any is still awaiting the channel's confirmation. Null for documents without deliveries, such as incoming documents and filed reports.",
    examples: ["delivered"],
});

/** The document list's filters, which the MCP server's `search_documents` takes too. */
export const transmittedDocumentFilters = z.object({
    deliveryStatus: deliveryStatusSchema.optional().openapi({
        description: "Filter outgoing documents by their summarised delivery status: `delivered` (confirmed on at least one channel), `failed` (every delivery failed) or `pending` (still awaiting confirmation). Documents without deliveries never match.",
        examples: ["failed"],
    }),
    direction: documentDirectionSchema.optional().openapi({
        description: "Filter documents by direction (incoming or outgoing)",
    }),
    from: z.coerce.date().optional().openapi({
        description: "Filter documents created from this timestamp (inclusive).",
        examples: ["2024-01-01T00:00:00Z"],
        format: "date-time",
    }),
    search: z.string().optional().openapi({
        description: "Search term to filter documents",
        examples: ["invoice"],
    }),
    to: z.coerce.date().optional().openapi({
        description: "Filter documents created until this timestamp (exclusive).",
        examples: ["2024-12-31T23:59:59Z"],
        format: "date-time",
    }),
    type: transmittedDocumentTypeSchema.optional().openapi({
        description: "Filter documents by type",
        examples: ["invoice"],
    }),
});

export const deliveryChannelSchema = z.enum(deliveryChannels).openapi({
    description: "The channel a delivery went over.",
    ref: "DeliveryChannel",
});

export const deliveryFailureCategorySchema = z.enum(deliveryFailureCategories).openapi({
    description: "Why the delivery failed, in the same terms for every channel and access point: `recipient_not_found` (the address is not registered on the network, or the mailbox does not exist), `document_not_supported` (the recipient does not receive this document type), `validation` (the document was refused by a rule), `transport` (it could not be transmitted, or the mail server did not take the message), `recipient_rejected` (the recipient or their server refused it, for email a block or spam complaint), `duplicate` or `other`.",
    ref: "DeliveryFailureCategory",
});

export const deliveryFailureResponse = z.object({
    category: openEnum(deliveryFailureCategorySchema).openapi({
        examples: ["validation"],
    }),
    message: z.string().nullable().openapi({
        description: "What went wrong, as the channel or access point described it.",
    }),
    providerCode: z.string().nullable().openapi({
        description: "The access point's or mail service's own code for the failure, when it reported one: an access point error code, or a bounce type such as `HardBounce`.",
        examples: ["TXE-1005"],
    }),
}).openapi({ ref: "DeliveryFailure" });

export const deliveryNotRetryableReasonSchema = z.enum(["being_checked", "retry_in_progress"]).openapi({
    description: "Why a delivery cannot be sent again right now: `being_checked` while the channel is still asked whether it arrived, `retry_in_progress` while a later delivery to the same address is.",
    ref: "DeliveryNotRetryableReason",
});

export const deliveryResponse = z.object({
    id: z.string().openapi({
        description: "The delivery ID. It identifies this delivery in `document.delivery_status_changed` webhook events.",
        examples: ["dlv_01JQZ8X0M4T7RB6K9V2NDHW3PA"],
    }),
    channel: openEnum(deliveryChannelSchema).openapi({
        description: "How the document was sent to this address.",
        examples: ["peppol"],
    }),
    address: z.string().openapi({
        description: "The Peppol address or email address the document was sent to.",
        examples: ["0208:0428643097"],
    }),
    status: deliveryStatusSchema.openapi({
        description: "The status of this delivery. See `failure` when it is `failed`.",
        examples: ["delivered"],
    }),
    statusChangedAt: z.string().datetime().openapi({
        description: "When the delivery reached its current status.",
    }),
    failure: deliveryFailureResponse.nullable().openapi({
        description: "Why the delivery failed. Null unless the status is `failed`.",
    }),
    references: z.object({
        peppolMessageId: z.string().nullable().optional().openapi({ description: "The AS4 message ID of the transmission." }),
        peppolConversationId: z.string().nullable().optional().openapi({ description: "The AS4 conversation ID of the transmission." }),
        envelopeId: z.string().nullable().optional().openapi({ description: "The envelope ID (SBDH instance identifier) of the transmission." }),
        messageId: z.string().nullable().optional().openapi({ description: "The mail service's message ID of the email, for `email` deliveries. It is the ID a bounce or delivery notification from the mail service refers to. Null when the delivery predates message tracking." }),
    }).openapi({
        description: "The identifiers the delivery is known by on its channel: the AS4 and envelope IDs for `peppol` deliveries, the mail service's `messageId` for `email` deliveries.",
        ref: "DeliveryReferences",
    }),
    createdAt: z.string().datetime().openapi({
        description: "When the delivery was handed to its channel.",
    }),
    beingChecked: z.boolean().openapi({
        description: "Whether the channel is still asked whether a `pending` delivery arrived. False for a delivery that is no longer pending, and for a pending one whose outcome stays unknown because the channel stopped answering.",
    }),
    lastCheckedAt: z.string().datetime().nullable().openapi({
        description: "When the channel was last asked about a `pending` delivery. Null once the delivery is no longer pending, or when it was not asked about yet.",
    }),
    retryOfDeliveryId: z.string().nullable().openapi({
        description: "The delivery this one sent again, over the same channel to the same address. Null for a delivery of the document's own send.",
    }),
    startedBy: z.object({
        type: openEnum(z.enum(["member", "apiKey", "support"])).openapi({ description: "Whether a team member, an API key or Recommand support started the delivery." }),
        name: z.string().nullable().openapi({ description: "The member's email address or the API key's name. Null for Recommand support." }),
    }).nullable().openapi({
        description: "Who sent the document again, for a delivery that retried another. Null for a delivery of the document's own send.",
        ref: "DeliveryStarter",
    }),
    retryable: z.boolean().openapi({
        description: "Whether the document can be sent again over this delivery's channel to its address right now. See `notRetryableReason` when it cannot.",
    }),
    notRetryableReason: openEnum(deliveryNotRetryableReasonSchema).nullable().openapi({
        description: "Why the delivery cannot be sent again right now: `being_checked` while the channel is still asked whether it arrived, `retry_in_progress` while a later delivery to the same address is. Null when it can.",
    }),
}).openapi({ ref: "DocumentDelivery" });

export const transmittedDocumentResponse = z.object({
    id: z.string().openapi({
        description: "The Recommand document ID. Use it with the other document endpoints.",
        examples: ["doc_01JQZ8X0M4T7RB6K9V2NDHW3PA"],
    }),
    teamId: z.string().openapi({
        description: "The ID of the team the document belongs to.",
        examples: ["team_01JQZ8X0M4T7RB6K9V2NDHW3PA"],
    }),
    companyId: z.string().openapi({
        description: "The ID of the company the document was sent for or received by.",
        examples: ["c_01JQZ8X0M4T7RB6K9V2NDHW3PA"],
    }),
    direction: documentDirectionSchema.openapi({
        description: "Whether the document was received by this company (`incoming`) or sent by it (`outgoing`).",
    }),
    senderId: z.string().openapi({
        description: "The Peppol address of the sender, as `scheme:identifier`.",
        examples: ["0208:1012081766"],
    }),
    receiverId: z.string().nullable().openapi({
        description: "The Peppol address of the receiver, as `scheme:identifier`. Null for documents that were never addressed on the network, such as email-only sends and French e-reporting reports.",
        examples: ["0208:0428643097"],
    }),
    docTypeId: z.string().openapi({
        description: "The full Peppol document type identifier the document was exchanged under. It names the syntax and the customization the document follows.",
        examples: ["urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1"],
    }),
    processId: z.string().openapi({
        description: "The Peppol process identifier the document was exchanged under. It names the business process the document type is used in.",
        examples: ["urn:fdc:peppol.eu:2017:poacc:billing:01:1.0"],
    }),
    countryC1: z.string().openapi({
        description: "The country of the originating sender (Peppol corner 1), in ISO 3166-1 alpha-2 format. Peppol requires it on every transmission so receivers can apply country-specific rules.",
        examples: ["BE"],
    }),
    type: transmittedDocumentTypeSchema.openapi({
        description: "What kind of document this is. `unknown` means the document could not be recognised as one of the supported types, in which case `parsed` is null and only the XML is available.",
        examples: ["invoice"],
    }),
    readAt: z.string().datetime().nullable().openapi({
        description: "When the document was marked as read. Null while it is unread, which is what puts an incoming document in the inbox.",
    }),
    createdAt: z.string().datetime().openapi({
        description: "When the document was sent or received.",
    }),
    updatedAt: z.string().datetime().openapi({
        description: "When the document record last changed.",
    }),
    xml: z.string().nullable().openapi({
        description: "The document as XML, exactly as it went over the network. Null for documents that have no XML body, such as French e-reporting reports.",
    }),
    parsed: z.union([
        invoiceSchema,
        creditNoteSchema,
        selfBillingInvoiceSchema,
        selfBillingCreditNoteSchema,
        messageLevelResponseSchema,
        invoiceResponseSchema,
        franceCdarSchema,
        frenchB2CReportSchema,
        // The stored shape, which reads back reports filed before the invoicing
        // framework was part of a cross-border report.
        storedFrenchB2BiReportSchema,
        z.null(),
    ]).openapi({
        description: "The document read into the JSON shape of its type, so you do not have to parse the XML yourself. Null when the type is `unknown` or the payload was not kept.",
    }),
    validation: validationResponse.nullable().openapi({
        description: "The outcome of validating the document against the rules of its document type. Null when the document was not validated.",
    }),
    sentOverPeppol: z.boolean().openapi({
        description: "Whether the document was handed over to the Peppol network. False for a document that was only delivered by email. Whether it reached the recipient is what `deliveryStatus` and `deliveries` say.",
        examples: [true],
    }),
    sentOverEmail: z.boolean().openapi({
        description: "Whether the document was delivered by email, either as the only channel or alongside Peppol.",
        examples: [false],
    }),
    emailRecipients: z.array(z.string()).openapi({
        description: "The email addresses the document was delivered to. Empty when it was not sent by email.",
        examples: [[]],
    }),
    labels: z.array(labelSummaryResponse).openapi({
        description: "The labels assigned to this document. Manage them with the assign and unassign label endpoints.",
    }),
    peppolMessageId: z.string().nullable().openapi({
        description: "The AS4 message ID of the transmission. Null when the document did not travel over Peppol, and for playground teams, whose transmissions are simulated.",
    }),
    peppolConversationId: z.string().nullable().openapi({
        description: "The AS4 conversation ID the transmission belongs to. It ties a document to the responses that follow it.",
    }),
    receivedPeppolSignalMessage: z.string().nullable().openapi({
        description: "The AS4 signal message the receiving access point returned to acknowledge an outgoing transmission. Null for incoming documents and when the access point returned none.",
    }),
    envelopeId: z.string().nullable().openapi({
        description: "The envelope ID of the document, also known as the SBDH instance identifier (Standard Business Document Header Instance Identifier)",
    }),
    reporting: frenchReportingStatusResponse.nullable().openapi({
        description: "Where a French e-reporting report stands with the tax administration. Null for documents that are not reports.",
    }),
    deliveryStatus: deliveryStatusResponse,
    deliveries: z.array(deliveryResponse).openapi({
        description: "Where an outgoing document stands with each recipient: one entry per channel and address it was sent to. Empty for incoming documents and filed reports. `sentOverPeppol` says the document was handed to the network; a delivery says whether it arrived.",
    }),
}).openapi({ ref: "TransmittedDocument" });
