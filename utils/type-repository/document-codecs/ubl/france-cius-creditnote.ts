import { frenchRegulatedCreditNoteToUBL } from "@peppol/utils/parsing/creditnote/ubl-france-regulated/to-xml";
import { parseFrenchRegulatedCreditNoteFromUBL } from "@peppol/utils/parsing/creditnote/ubl-france-regulated/from-xml";
import { creditNoteDocumentType } from "@peppol/utils/type-repository/document-types/creditNote";
import { ublCustomizationId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import type { CodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";
import {
  resolveFranceBillingProcessId,
  FRANCE_CIUS_CUSTOMIZATION_ID,
  isFranceCiusCustomizationId,
  withFranceBusinessProcess,
} from "@peppol/utils/type-repository/peppol/france-process";

const regulatedProcessId = "urn:peppol:france:billing:regulated";
const nonRegulatedProcessId = "urn:peppol:france:billing:non-regulated";

export const ublFranceCiusCreditnoteCodec: CodecWithPeppolBinding<
  [typeof creditNoteDocumentType]
> = {
  key: "ubl-france-cius-creditnote",
  translatableTitle: "France UBL Credit Note CIUS",

  supportedDocumentTypes: [creditNoteDocumentType],
  // A French CIUS document may declare plain EN 16931 in BT-24, so only the doc type says the French rules apply.
  validationProfile: "fr-cius",
  peppol: {
    docTypeId: "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2::CreditNote##urn:cen.eu:en16931:2017#compliant#urn:peppol:france:billing:cius:1.0::2.1",
    supportedProcessIds: [
      regulatedProcessId,
      nonRegulatedProcessId,
    ],
    smpRegistration: [
      {
        processId: regulatedProcessId,
        translatableTitle: "France UBL Credit Note CIUS",
      },
      {
        processId: nonRegulatedProcessId,
        translatableTitle: "France UBL Credit Note CIUS (Non-Regulated)",
      },
    ],
  },

  encode: (document, context) => {
    const processId = resolveFranceBillingProcessId(
      context.processId,
      document.countrySpecific?.businessProcess,
    );
    return frenchRegulatedCreditNoteToUBL({
      creditNote: document,
      senderAddress: context.senderAddress,
      recipientAddress: context.recipientAddress,
      isDocumentValidationEnforced: context.isDocumentValidationEnforced,
      profile: { customizationId: FRANCE_CIUS_CUSTOMIZATION_ID, processId },
    });
  },

  decode: (raw, processId) =>
    withFranceBusinessProcess(
      parseFrenchRegulatedCreditNoteFromUBL(typeof raw === "string" ? raw : raw.toString("utf8")),
      processId,
    ),

  detectDocumentType: () => creditNoteDocumentType,

  matchesXml: (document, context) =>
    isFranceCiusCustomizationId(ublCustomizationId(document.CreditNote), context),
};

export default ublFranceCiusCreditnoteCodec;
