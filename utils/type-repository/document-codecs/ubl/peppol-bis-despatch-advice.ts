import { despatchAdviceToUBL } from "@peppol/utils/parsing/despatch-advice/to-xml";
import { parseDespatchAdviceFromXML } from "@peppol/utils/parsing/despatch-advice/from-xml";
import { despatchAdviceDocumentType } from "@peppol/utils/type-repository/document-types/despatchAdvice";
import { ublCustomizationId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import type { CodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";

const customizationId = "urn:fdc:peppol.eu:poacc:trns:despatch_advice:3";
const defaultProcessId = "urn:fdc:peppol.eu:poacc:bis:despatch_advice:3";

export const peppolUblDespatchAdviceCodec: CodecWithPeppolBinding<
  [typeof despatchAdviceDocumentType]
> = {
  key: "peppol-ubl-despatch-advice",
  translatableTitle: "Peppol Despatch Advice transaction 3",

  supportedDocumentTypes: [despatchAdviceDocumentType],
  peppol: {
    docTypeId:
      "urn:oasis:names:specification:ubl:schema:xsd:DespatchAdvice-2::DespatchAdvice##urn:fdc:peppol.eu:poacc:trns:despatch_advice:3::2.1",
    supportedProcessIds: [defaultProcessId],
    smpRegistration: [
      { processId: defaultProcessId, translatableTitle: "Peppol BIS Despatch Advice 3" },
    ],
  },

  encode: (document, { processId = defaultProcessId, ...context }) =>
    despatchAdviceToUBL({
      despatchAdvice: document,
      senderAddress: context.senderAddress,
      recipientAddress: context.recipientAddress,
      isDocumentValidationEnforced: context.isDocumentValidationEnforced,
      profile: { customizationId, processId },
    }),

  decode: (raw) =>
    parseDespatchAdviceFromXML(typeof raw === "string" ? raw : raw.toString("utf8")),

  detectDocumentType: () => despatchAdviceDocumentType,

  matchesXml: (document) => ublCustomizationId(document.DespatchAdvice) === customizationId,
};

export default peppolUblDespatchAdviceCodec;
