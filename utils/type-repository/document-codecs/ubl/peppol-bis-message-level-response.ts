import { messageLevelResponseToXML } from "@peppol/utils/parsing/message-level-response/to-xml";
import { parseMessageLevelResponseFromXML } from "@peppol/utils/parsing/message-level-response/from-xml";
import { messageLevelResponseDocumentType } from "@peppol/utils/type-repository/document-types/messageLevelResponse";
import { ublCustomizationId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import type { CodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";

const customizationId = "urn:fdc:peppol.eu:poacc:trns:mlr:3";
const defaultProcessId = "urn:fdc:peppol.eu:poacc:bis:mlr:3";

export const peppolUblMlrCodec: CodecWithPeppolBinding<
  [typeof messageLevelResponseDocumentType]
> = {
  key: "peppol-ubl-mlr",
  translatableTitle: "Message Level Response",

  supportedDocumentTypes: [messageLevelResponseDocumentType],
  peppol: {
    docTypeId: "urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2::ApplicationResponse##urn:fdc:peppol.eu:poacc:trns:mlr:3::2.1",
    supportedProcessIds: [defaultProcessId],
    smpRegistration: [
      { processId: defaultProcessId, translatableTitle: "Message Level Response" },
    ],
  },

  encode: (document, { processId = defaultProcessId, ...context }) =>
    messageLevelResponseToXML({
      messageLevelResponse: document,
      senderAddress: context.senderAddress,
      recipientAddress: context.recipientAddress,
      profile: { customizationId, processId },
    }),

  decode: (raw) =>
    parseMessageLevelResponseFromXML(typeof raw === "string" ? raw : raw.toString("utf8")),

  detectDocumentType: () => messageLevelResponseDocumentType,

  matchesXml: (document) =>
    ublCustomizationId(document.ApplicationResponse) === customizationId,
};

export default peppolUblMlrCodec;
