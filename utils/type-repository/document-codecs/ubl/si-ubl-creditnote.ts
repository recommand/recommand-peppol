import { creditNoteToUBL } from "@peppol/utils/parsing/creditnote/peppol-ubl-bis3/to-xml";
import { parseCreditNoteFromXML } from "@peppol/utils/parsing/creditnote/peppol-ubl-bis3/from-xml";
import { creditNoteDocumentType } from "@peppol/utils/type-repository/document-types/creditNote";
import { ublCustomizationId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import type { CodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";

const customizationId =
  "urn:cen.eu:en16931:2017#compliant#urn:fdc:nen.nl:nlcius:v1.0";
const defaultProcessId = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";

export const siUblCreditnoteCodec: CodecWithPeppolBinding<
  [typeof creditNoteDocumentType]
> = {
  key: "si-ubl-creditnote",
  translatableTitle: "SI-UBL 2.0 Credit Note",
  supportedDocumentTypes: [creditNoteDocumentType],
  acceptsEmailEndpoint: true,
  peppol: {
    docTypeId: `urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2::CreditNote##${customizationId}::2.1`,
    supportedProcessIds: [defaultProcessId],
    smpRegistration: [
      { processId: defaultProcessId, translatableTitle: "SI-UBL 2.0 Credit Note" },
    ],
  },

  encode: (document, { processId = defaultProcessId, ...context }) =>
    creditNoteToUBL({
      creditNote: document,
      senderAddress: context.senderAddress,
      recipientAddress: context.recipientAddress,
      isDocumentValidationEnforced: context.isDocumentValidationEnforced,
      profile: { customizationId, processId },
    }),
  decode: (raw) =>
    parseCreditNoteFromXML(
      typeof raw === "string" ? raw : raw.toString("utf8"),
    ),
  detectDocumentType: () => creditNoteDocumentType,
  matchesXml: (document) =>
    ublCustomizationId(document.CreditNote) === customizationId,
};

export const siUblCreditnoteFormat = {
  key: siUblCreditnoteCodec.key,
  supportedProcessIds: siUblCreditnoteCodec.peppol.supportedProcessIds,
};
