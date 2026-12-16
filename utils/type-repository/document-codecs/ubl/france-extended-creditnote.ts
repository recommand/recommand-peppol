import { frenchRegulatedCreditNoteToUBL } from "@peppol/utils/parsing/creditnote/ubl-france-regulated/to-xml";
import { parseFrenchRegulatedCreditNoteFromUBL } from "@peppol/utils/parsing/creditnote/ubl-france-regulated/from-xml";
import { creditNoteDocumentType } from "@peppol/utils/type-repository/document-types/creditNote";
import { ublCustomizationId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import type { CodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";
import {
  resolveFranceBillingProcessId,
  FRANCE_EXTENDED_CUSTOMIZATION_ID,
  isFranceExtendedCustomizationId,
  withFranceBusinessProcess,
} from "@peppol/utils/type-repository/peppol/france-process";

const docTypeId =
  "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2::CreditNote##urn:cen.eu:en16931:2017#conformant#urn:peppol:france:billing:extended:1.0::2.1";

const regulatedProcessId = "urn:peppol:france:billing:regulated";
const nonRegulatedProcessId = "urn:peppol:france:billing:non-regulated";

export const ublFranceExtendedCreditnoteCodec: CodecWithPeppolBinding<
  [typeof creditNoteDocumentType]
> = {
  key: "ubl-france-extended-creditnote",
  translatableTitle: "France UBL Credit Note Extended",

  supportedDocumentTypes: [creditNoteDocumentType],
  // The doc type, not BT-24, decides which French rules apply.
  validationProfile: "fr-extended",
  peppol: {
    docTypeId,
    supportedProcessIds: [regulatedProcessId, nonRegulatedProcessId],
    smpRegistration: [
      {
        processId: regulatedProcessId,
        translatableTitle: "France UBL Credit Note Extended",
      },
      {
        processId: nonRegulatedProcessId,
        translatableTitle:
          "France UBL Credit Note Extended (Non-Regulated)",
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
      profile: { customizationId: FRANCE_EXTENDED_CUSTOMIZATION_ID, processId },
    });
  },

  decode: (raw, processId) =>
    withFranceBusinessProcess(
      parseFrenchRegulatedCreditNoteFromUBL(typeof raw === "string" ? raw : raw.toString("utf8")),
      processId,
    ),

  detectDocumentType: () => creditNoteDocumentType,

  matchesXml: (document) =>
    isFranceExtendedCustomizationId(ublCustomizationId(document.CreditNote)),
};

export default ublFranceExtendedCreditnoteCodec;
