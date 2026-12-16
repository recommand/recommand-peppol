import { invoiceToUBL } from "@peppol/utils/parsing/invoice/peppol-ubl-bis3/to-xml";
import { parseInvoiceFromXML } from "@peppol/utils/parsing/invoice/peppol-ubl-bis3/from-xml";
import { assertXRechnungRequirements } from "@peppol/utils/parsing/xrechnung/requirements";
import { invoiceDocumentType } from "@peppol/utils/type-repository/document-types/invoice";
import { ublCustomizationId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import type { CodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";
import { XRECHNUNG_CUSTOMIZATION_ID, XRECHNUNG_PROCESS_ID } from "@peppol/utils/type-repository/document-codecs/xrechnung";

export const xrechnungUblInvoiceCodec: CodecWithPeppolBinding<
  [typeof invoiceDocumentType]
> = {
  key: "xrechnung-ubl-invoice",
  translatableTitle: "XRechnung 3.0 UBL Invoice",
  supportedDocumentTypes: [invoiceDocumentType],
  acceptsEmailEndpoint: true,
  peppol: {
    docTypeId: `urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##${XRECHNUNG_CUSTOMIZATION_ID}::2.1`,
    supportedProcessIds: [XRECHNUNG_PROCESS_ID],
    smpRegistration: [
      { processId: XRECHNUNG_PROCESS_ID, translatableTitle: "XRechnung 3.0 UBL Invoice" },
    ],
  },

  encode: (document, { processId = XRECHNUNG_PROCESS_ID, ...context }) => {
    assertXRechnungRequirements(document, context.recipientAddress);
    return invoiceToUBL({
      invoice: document,
      senderAddress: context.senderAddress,
      recipientAddress: context.recipientAddress,
      isDocumentValidationEnforced: context.isDocumentValidationEnforced,
      profile: { customizationId: XRECHNUNG_CUSTOMIZATION_ID, processId },
    });
  },
  decode: (raw) =>
    parseInvoiceFromXML(typeof raw === "string" ? raw : raw.toString("utf8")),
  detectDocumentType: () => invoiceDocumentType,
  matchesXml: (document) =>
    ublCustomizationId(document.Invoice) === XRECHNUNG_CUSTOMIZATION_ID,
};
