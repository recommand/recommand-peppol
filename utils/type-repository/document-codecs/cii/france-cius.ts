import { frenchRegulatedInvoiceToCII } from "@peppol/utils/parsing/invoice/cii-d22b-france-regulated/to-xml";
import { parseFrenchRegulatedInvoiceFromCII } from "@peppol/utils/parsing/invoice/cii-d22b-france-regulated/from-xml";
import { frenchRegulatedCreditNoteToCII } from "@peppol/utils/parsing/creditnote/cii-d22b-france-regulated/to-xml";
import { parseFrenchRegulatedCreditNoteFromCII } from "@peppol/utils/parsing/creditnote/cii-d22b-france-regulated/from-xml";
import { invoiceDocumentType } from "@peppol/utils/type-repository/document-types/invoice";
import { creditNoteDocumentType } from "@peppol/utils/type-repository/document-types/creditNote";
import { ciiDocumentType } from "@peppol/utils/type-repository/document-codecs/cii/document-type";
import { ciiGuidelineId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import type { CodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";
import {
  resolveFranceBillingProcessId,
  FRANCE_CIUS_CUSTOMIZATION_ID,
  isFranceCiusCustomizationId,
  withFranceBusinessProcess,
} from "@peppol/utils/type-repository/peppol/france-process";

const regulatedProcessId = "urn:peppol:france:billing:regulated";
const nonRegulatedProcessId = "urn:peppol:france:billing:non-regulated";

export const ciiD22bFranceCiusCodec: CodecWithPeppolBinding<
  [typeof invoiceDocumentType, typeof creditNoteDocumentType]
> = {
  key: "cii-d22b-france-cius",
  translatableTitle: "France CII Invoice + Credit Note CIUS",

  supportedDocumentTypes: [invoiceDocumentType, creditNoteDocumentType],
  // A French CIUS document may declare plain EN 16931 in BT-24, so only the doc type says the French rules apply.
  validationProfile: "fr-cius",
  peppol: {
    docTypeId: "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100::CrossIndustryInvoice##urn:cen.eu:en16931:2017#compliant#urn:peppol:france:billing:cius:1.0::D22B",
    supportedProcessIds: [
      regulatedProcessId,
      nonRegulatedProcessId,
    ],
    smpRegistration: [
      {
        processId: regulatedProcessId,
        translatableTitle: "France CII Invoice + Credit Note CIUS",
      },
      {
        processId: nonRegulatedProcessId,
        translatableTitle:
          "France CII Invoice + Credit Note CIUS (Non-Regulated)",
      },
    ],
  },

  encode: (document, context) => {
    const processId = resolveFranceBillingProcessId(
      context.processId,
      document.countrySpecific?.businessProcess,
    );
    return "creditNoteNumber" in document
      ? frenchRegulatedCreditNoteToCII({
          creditNote: document,
          senderAddress: context.senderAddress,
          recipientAddress: context.recipientAddress,
          isDocumentValidationEnforced: context.isDocumentValidationEnforced,
          profile: { customizationId: FRANCE_CIUS_CUSTOMIZATION_ID, processId },
        })
      : frenchRegulatedInvoiceToCII({
          invoice: document,
          senderAddress: context.senderAddress,
          recipientAddress: context.recipientAddress,
          isDocumentValidationEnforced: context.isDocumentValidationEnforced,
          profile: { customizationId: FRANCE_CIUS_CUSTOMIZATION_ID, processId },
        });
  },

  decode: (raw, processId) => {
    const xml = typeof raw === "string" ? raw : raw.toString("utf8");
    return withFranceBusinessProcess(
      ciiDocumentType(xml) === creditNoteDocumentType
        ? parseFrenchRegulatedCreditNoteFromCII(xml)
        : parseFrenchRegulatedInvoiceFromCII(xml),
      processId,
    );
  },

  detectDocumentType: (raw) =>
    ciiDocumentType(typeof raw === "string" ? raw : raw.toString("utf8")),

  matchesXml: (document, context) =>
    isFranceCiusCustomizationId(ciiGuidelineId(document.CrossIndustryInvoice), context),
};

export default ciiD22bFranceCiusCodec;
