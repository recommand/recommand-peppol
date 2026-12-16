import { creditNoteToUBL } from "@peppol/utils/parsing/creditnote/peppol-ubl-bis3/to-xml";
import { parseCreditNoteFromXML } from "@peppol/utils/parsing/creditnote/peppol-ubl-bis3/from-xml";
import { assertXRechnungRequirements } from "@peppol/utils/parsing/xrechnung/requirements";
import { creditNoteDocumentType } from "@peppol/utils/type-repository/document-types/creditNote";
import { ublCustomizationId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import type { CodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";
import { XRECHNUNG_CUSTOMIZATION_ID, XRECHNUNG_PROCESS_ID } from "@peppol/utils/type-repository/document-codecs/xrechnung";

export const xrechnungUblCreditnoteCodec: CodecWithPeppolBinding<
  [typeof creditNoteDocumentType]
> = {
  key: "xrechnung-ubl-creditnote",
  translatableTitle: "XRechnung 3.0 UBL Credit Note",
  supportedDocumentTypes: [creditNoteDocumentType],
  acceptsEmailEndpoint: true,
  peppol: {
    docTypeId: `urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2::CreditNote##${XRECHNUNG_CUSTOMIZATION_ID}::2.1`,
    supportedProcessIds: [XRECHNUNG_PROCESS_ID],
    smpRegistration: [
      { processId: XRECHNUNG_PROCESS_ID, translatableTitle: "XRechnung 3.0 UBL Credit Note" },
    ],
  },

  encode: (document, { processId = XRECHNUNG_PROCESS_ID, ...context }) => {
    assertXRechnungRequirements(document, context.recipientAddress);
    return creditNoteToUBL({
      creditNote: document,
      senderAddress: context.senderAddress,
      recipientAddress: context.recipientAddress,
      isDocumentValidationEnforced: context.isDocumentValidationEnforced,
      profile: { customizationId: XRECHNUNG_CUSTOMIZATION_ID, processId },
    });
  },
  decode: (raw) =>
    parseCreditNoteFromXML(typeof raw === "string" ? raw : raw.toString("utf8")),
  detectDocumentType: () => creditNoteDocumentType,
  matchesXml: (document) =>
    ublCustomizationId(document.CreditNote) === XRECHNUNG_CUSTOMIZATION_ID,
};
