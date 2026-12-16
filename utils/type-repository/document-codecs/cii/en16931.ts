import { invoiceToCII } from "@peppol/utils/parsing/invoice/cii-d22b/to-xml";
import { parseInvoiceFromCII } from "@peppol/utils/parsing/invoice/cii-d22b/from-xml";
import { creditNoteToCII } from "@peppol/utils/parsing/creditnote/cii-d22b/to-xml";
import { parseCreditNoteFromCII } from "@peppol/utils/parsing/creditnote/cii-d22b/from-xml";
import { invoiceDocumentType } from "@peppol/utils/type-repository/document-types/invoice";
import { creditNoteDocumentType } from "@peppol/utils/type-repository/document-types/creditNote";
import { ciiDocumentType } from "@peppol/utils/type-repository/document-codecs/cii/document-type";
import { ciiGuidelineId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import type { CodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";

const guidelineId = "urn:cen.eu:en16931:2017";
const defaultProcessId = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";

export const ciiD22bEn16931Codec: CodecWithPeppolBinding<
  [typeof invoiceDocumentType, typeof creditNoteDocumentType]
> = {
  key: "cii-d22b-en16931",
  translatableTitle: "EN 16931 CII Invoice + Credit Note D22B",

  supportedDocumentTypes: [invoiceDocumentType, creditNoteDocumentType],
  acceptsEmailEndpoint: true,
  peppol: {
    docTypeId: "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100::CrossIndustryInvoice##urn:cen.eu:en16931:2017::D22B",
    supportedProcessIds: [defaultProcessId],
  },

  encode: (document, { processId = defaultProcessId, ...context }) =>
    "creditNoteNumber" in document
      ? creditNoteToCII({
          creditNote: document,
          senderAddress: context.senderAddress,
          recipientAddress: context.recipientAddress,
          isDocumentValidationEnforced: context.isDocumentValidationEnforced,
          profile: { customizationId: guidelineId, processId },
        })
      : invoiceToCII({
          invoice: document,
          senderAddress: context.senderAddress,
          recipientAddress: context.recipientAddress,
          isDocumentValidationEnforced: context.isDocumentValidationEnforced,
          profile: { customizationId: guidelineId, processId },
        }),

  decode: (raw) => {
    const xml = typeof raw === "string" ? raw : raw.toString("utf8");
    return ciiDocumentType(xml) === creditNoteDocumentType
      ? parseCreditNoteFromCII(xml)
      : parseInvoiceFromCII(xml);
  },

  detectDocumentType: (raw) =>
    ciiDocumentType(typeof raw === "string" ? raw : raw.toString("utf8")),

  matchesXml: (document) =>
    ciiGuidelineId(document.CrossIndustryInvoice) === guidelineId,
};

const en16931Process = "urn:fdc:peppol.eu:poacc:en16931:any";
const d16bTitle = "EN 16931 CII Invoice + Credit Note D16B";

export const ciiD16bEn16931Codec: typeof ciiD22bEn16931Codec = {
  ...ciiD22bEn16931Codec,
  key: "cii-d16b-en16931",
  translatableTitle: d16bTitle,
  peppol: {
    docTypeId: "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100::CrossIndustryInvoice##urn:cen.eu:en16931:2017::D16B",
    supportedProcessIds: [en16931Process],
    smpRegistration: [{ processId: en16931Process, translatableTitle: d16bTitle }],
  },
  encode: (document, context) =>
    ciiD22bEn16931Codec.encode(document, { ...context, processId: context.processId ?? en16931Process }),
};

export default ciiD22bEn16931Codec;
