import { formatISO } from "date-fns";
import { renderInvoiceResponse } from "@peppol/utils/document-renderer";
import {
  invoiceResponseSchema,
  sendInvoiceResponseSchema,
} from "@peppol/utils/parsing/invoice-response/schemas";
import { getDocumentTypeTitle } from "@peppol/lib/client/document-type-labels";
import type { DocumentType } from "./types";

export const invoiceResponseDocumentType: DocumentType<
  typeof sendInvoiceResponseSchema,
  typeof invoiceResponseSchema
> = {
  key: "invoiceResponse",
  translatableTitle: getDocumentTypeTitle("invoiceResponse"),
  class: "transactionMessaging",
  sendSchema: sendInvoiceResponseSchema,
  documentSchema: invoiceResponseSchema,

  preprocessFromSendAPI: (data, { company }) => {
    const invoiceResponse = sendInvoiceResponseSchema.parse(data.document);
    return {
      ...invoiceResponse,
      id: invoiceResponse.id || Bun.randomUUIDv7(),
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
    extractDocumentDetails: (document) => ({
      // The invoice the response answers is what its reader looks for.
      documentNumber: document.documentReference.id,
      amount: undefined,
      currency: undefined,
      senderName: document.sender.name,
      receiverName: document.receiver.name,
    }),
  },

  extractCounterparties: (document) => ({
    senderName: document.sender.name,
    receiverName: document.receiver.name,
  }),

  extractSearchableText: (document) =>
    [
      document.id,
      document.documentReference.id,
      document.sender.name,
      document.receiver.name,
      document.seller?.name,
      document.buyer?.name,
    ]
      .filter(Boolean)
      .join(" "),

  extractDocumentNumber: (document) => document.id,
};

export default invoiceResponseDocumentType;
