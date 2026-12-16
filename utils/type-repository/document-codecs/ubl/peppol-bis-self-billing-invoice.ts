import { selfBillingInvoiceToUBL } from "@peppol/utils/parsing/self-billing-invoice/to-xml";
import { parseSelfBillingInvoiceFromXML } from "@peppol/utils/parsing/self-billing-invoice/from-xml";
import { selfBillingInvoiceDocumentType } from "@peppol/utils/type-repository/document-types/selfBillingInvoice";
import { ublCustomizationId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import type { CodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";

const customizationId =
  "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:selfbilling:3.0";
const defaultProcessId = "urn:fdc:peppol.eu:2017:poacc:selfbilling:01:1.0";

export const peppolUblSelfbillingInvoiceCodec: CodecWithPeppolBinding<
  [typeof selfBillingInvoiceDocumentType]
> = {
  key: "peppol-ubl-selfbilling-invoice",
  translatableTitle: "Peppol BIS Self-Billing 3.0 Invoice",

  supportedDocumentTypes: [selfBillingInvoiceDocumentType],
  peppol: {
    docTypeId: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:selfbilling:3.0::2.1",
    supportedProcessIds: [defaultProcessId],
    smpRegistration: [
      { processId: defaultProcessId, translatableTitle: "Peppol BIS Self-Billing 3.0 Invoice" },
    ],
  },

  encode: (document, { processId = defaultProcessId, ...context }) =>
    selfBillingInvoiceToUBL({
      selfBillingInvoice: document,
      senderAddress: context.senderAddress,
      recipientAddress: context.recipientAddress,
      isDocumentValidationEnforced: context.isDocumentValidationEnforced,
      profile: { customizationId, processId },
    }),

  decode: (raw) =>
    parseSelfBillingInvoiceFromXML(typeof raw === "string" ? raw : raw.toString("utf8")),

  detectDocumentType: () => selfBillingInvoiceDocumentType,

  matchesXml: (document) =>
    ublCustomizationId(document.Invoice) === customizationId,
};

export default peppolUblSelfbillingInvoiceCodec;
