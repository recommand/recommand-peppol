import { formatISO } from "date-fns";
import { renderInvoiceResponse } from "@peppol/utils/document-renderer";
import {
  invoiceResponseSchema,
  sendInvoiceResponseSchema,
} from "@peppol/utils/parsing/invoice-response/schemas";
import { getDocumentTypeTitle } from "@peppol/lib/client/document-type-labels";
import type { DocumentType } from "./types";
import { normalize } from "./normalize";

export const invoiceResponseDocumentType: DocumentType<
  typeof sendInvoiceResponseSchema,
  typeof invoiceResponseSchema
> = {
  key: "invoiceResponse",
  translatableTitle: getDocumentTypeTitle("invoiceResponse"),
  class: "transactionMessaging",
  aiIntake: null,
  sendSchema: sendInvoiceResponseSchema,
  documentSchema: invoiceResponseSchema,

  preprocessFromSendAPI: (data, { company }) => {
    const invoiceResponse = sendInvoiceResponseSchema.parse(data.document);
    return {
      ...invoiceResponse,
      invoiceResponseNumber: normalize(invoiceResponse.invoiceResponseNumber) ?? Bun.randomUUIDv7(),
      issueDate:
        invoiceResponse.issueDate ??
        formatISO(new Date(), { representation: "date" }),
      sender: {
        ...invoiceResponse.sender,
        name: invoiceResponse.sender?.name ?? company.name,
      },
    };
  },

  render: (document, options, context) =>
    renderInvoiceResponse(document, options, {
      documentId: context.documentId,
      type: "invoiceResponse",
      documentTypeTitle: invoiceResponseDocumentType.translatableTitle,
    }),

  generateFilename: () => "document",

  pdfGeneration: undefined,

  email: {
    isEmailDeliverySupported: false,
    areEmailNotificationsSupported: true,
    extractDocumentDetails: (document) => {
      const { senderName, receiverName } =
        invoiceResponseDocumentType.extractCounterparties(document);
      return {
        // The invoice the response answers is what its reader looks for.
        documentNumber: normalize(document.documentReference.id) ?? undefined,
        amount: undefined,
        currency: undefined,
        senderName: senderName ?? undefined,
        receiverName: receiverName ?? undefined,
      };
    },
  },

  extractCounterparties: (document) => ({
    senderName: normalize(document.sender.name),
    receiverName: normalize(document.receiver.name),
  }),

  extractSearchableText: (document) =>
    [
      document.invoiceResponseNumber,
      document.documentReference.id,
      document.sender.name,
      document.receiver.name,
      document.seller?.name,
      document.buyer?.name,
    ]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(" "),

  extractDocumentNumber: (document) => normalize(document.invoiceResponseNumber),
};

export default invoiceResponseDocumentType;
