import { parseInvoiceResponseFromXML } from "@peppol/utils/parsing/invoice-response/from-xml";
import { invoiceResponseToXML } from "@peppol/utils/parsing/invoice-response/to-xml";
import { invoiceResponseDocumentType } from "@peppol/utils/type-repository/document-types/invoiceResponse";
import { ublCustomizationId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import type { CodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";

const customizationId = "urn:fdc:peppol.eu:poacc:trns:invoice_response:3";
const defaultProcessId = "urn:fdc:peppol.eu:poacc:bis:invoice_response:3";
// The process of an invoice whose sender expects a response; its responses may declare it too.
const billingWithResponseProcessId = "urn:peppol:bis:billing_with_response";

export const peppolUblInvoiceResponseCodec: CodecWithPeppolBinding<
  [typeof invoiceResponseDocumentType]
> = {
  key: "peppol-ubl-invoice-response",
  translatableTitle: "Invoice Response",

  supportedDocumentTypes: [invoiceResponseDocumentType],
  peppol: {
    docTypeId: "urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2::ApplicationResponse##urn:fdc:peppol.eu:poacc:trns:invoice_response:3::2.1",
    supportedProcessIds: [defaultProcessId, billingWithResponseProcessId],
    smpRegistration: [
      { processId: defaultProcessId, translatableTitle: "Invoice Response" },
    ],
  },

  encode: (document, { processId = defaultProcessId, ...context }) =>
    invoiceResponseToXML({
      invoiceResponse: document,
      senderAddress: context.senderAddress,
      recipientAddress: context.recipientAddress,
      profile: { customizationId, processId },
    }),

  decode: (raw) =>
    parseInvoiceResponseFromXML(typeof raw === "string" ? raw : raw.toString("utf8")),

  detectDocumentType: () => invoiceResponseDocumentType,

  matchesXml: (document) =>
    ublCustomizationId(document.ApplicationResponse) === customizationId,
};

export default peppolUblInvoiceResponseCodec;
