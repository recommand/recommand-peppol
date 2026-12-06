import { parseInvoiceResponseFromXML } from "@peppol/utils/parsing/invoice-response/from-xml";
import { invoiceResponseToXML } from "@peppol/utils/parsing/invoice-response/to-xml";
import { invoiceResponseDocumentType } from "../document-types/invoiceResponse";
import { ublCustomizationId } from "./xml-detection";
import type { DocumentFormat } from "./types";

const customizationId = "urn:fdc:peppol.eu:poacc:trns:invoice_response:3";
const processId = "urn:fdc:peppol.eu:poacc:bis:invoice_response:3";
// The process of an invoice whose sender expects a response; its responses may declare it too.
const billingWithResponseProcessId = "urn:peppol:bis:billing_with_response";

export const peppolUblInvoiceResponseFormat: DocumentFormat<
  [typeof invoiceResponseDocumentType]
> = {
  key: "peppol-ubl-invoice-response",
  translatableTitle: "Invoice Response",

  docTypeId: "urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2::ApplicationResponse##urn:fdc:peppol.eu:poacc:trns:invoice_response:3::2.1",
  supportedDocumentTypes: [invoiceResponseDocumentType],
  supportedProcessIds: [processId, billingWithResponseProcessId],
  smpRegistration: [
    { processId, translatableTitle: "Invoice Response" },
  ],

  encode: (document, processId, context) =>
    invoiceResponseToXML({
      invoiceResponse: document,
      senderAddress: context.senderAddress,
      recipientAddress: context.recipientAddress,
      profile: { customizationId, processId },
    }),

  decode: (raw) =>
    parseInvoiceResponseFromXML(typeof raw === "string" ? raw : raw.toString("utf8")),

  detectDocumentType: () => invoiceResponseDocumentType,

  isFormat: (document) =>
    ublCustomizationId(document.ApplicationResponse).trim().startsWith(customizationId),
};

export default peppolUblInvoiceResponseFormat;
