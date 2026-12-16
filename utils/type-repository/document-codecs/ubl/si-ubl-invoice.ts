import { invoiceToUBL } from "@peppol/utils/parsing/invoice/peppol-ubl-bis3/to-xml";
import { parseInvoiceFromXML } from "@peppol/utils/parsing/invoice/peppol-ubl-bis3/from-xml";
import { invoiceDocumentType } from "@peppol/utils/type-repository/document-types/invoice";
import { ublCustomizationId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import type { CodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";

const customizationId =
  "urn:cen.eu:en16931:2017#compliant#urn:fdc:nen.nl:nlcius:v1.0";
const defaultProcessId = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";

export const siUblInvoiceCodec: CodecWithPeppolBinding<
  [typeof invoiceDocumentType]
> = {
  key: "si-ubl-invoice",
  translatableTitle: "SI-UBL 2.0 Invoice",
  supportedDocumentTypes: [invoiceDocumentType],
  acceptsEmailEndpoint: true,
  peppol: {
    docTypeId: `urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##${customizationId}::2.1`,
    supportedProcessIds: [defaultProcessId],
    smpRegistration: [
      { processId: defaultProcessId, translatableTitle: "SI-UBL 2.0 Invoice" },
    ],
  },

  encode: (document, { processId = defaultProcessId, ...context }) =>
    invoiceToUBL({
      invoice: document,
      senderAddress: context.senderAddress,
      recipientAddress: context.recipientAddress,
      isDocumentValidationEnforced: context.isDocumentValidationEnforced,
      profile: { customizationId, processId },
    }),
  decode: (raw) =>
    parseInvoiceFromXML(
      typeof raw === "string" ? raw : raw.toString("utf8"),
    ),
  detectDocumentType: () => invoiceDocumentType,
  matchesXml: (document) =>
    ublCustomizationId(document.Invoice) === customizationId,
};

export const siUblInvoiceFormat = {
  key: siUblInvoiceCodec.key,
  supportedProcessIds: siUblInvoiceCodec.peppol.supportedProcessIds,
};
