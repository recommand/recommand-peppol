import { selfBillingCreditNoteToUBL } from "@peppol/utils/parsing/self-billing-creditnote/to-xml";
import { parseSelfBillingCreditNoteFromXML } from "@peppol/utils/parsing/self-billing-creditnote/from-xml";
import { selfBillingCreditNoteDocumentType } from "@peppol/utils/type-repository/document-types/selfBillingCreditNote";
import { ublCustomizationId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import type { CodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";

const customizationId =
  "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:selfbilling:3.0";
const defaultProcessId = "urn:fdc:peppol.eu:2017:poacc:selfbilling:01:1.0";

export const peppolUblSelfbillingCreditnoteCodec: CodecWithPeppolBinding<
  [typeof selfBillingCreditNoteDocumentType]
> = {
  key: "peppol-ubl-selfbilling-creditnote",
  translatableTitle: "Peppol BIS Self-Billing 3.0 Credit Note",

  supportedDocumentTypes: [selfBillingCreditNoteDocumentType],
  peppol: {
    docTypeId: "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2::CreditNote##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:selfbilling:3.0::2.1",
    supportedProcessIds: [defaultProcessId],
    smpRegistration: [
      { processId: defaultProcessId, translatableTitle: "Peppol BIS Self-Billing 3.0 Credit Note" },
    ],
  },

  encode: (document, { processId = defaultProcessId, ...context }) =>
    selfBillingCreditNoteToUBL({
      selfBillingCreditNote: document,
      senderAddress: context.senderAddress,
      recipientAddress: context.recipientAddress,
      isDocumentValidationEnforced: context.isDocumentValidationEnforced,
      profile: { customizationId, processId },
    }),

  decode: (raw) =>
    parseSelfBillingCreditNoteFromXML(typeof raw === "string" ? raw : raw.toString("utf8")),

  detectDocumentType: () => selfBillingCreditNoteDocumentType,

  matchesXml: (document) =>
    ublCustomizationId(document.CreditNote) === customizationId,
};

export default peppolUblSelfbillingCreditnoteCodec;
