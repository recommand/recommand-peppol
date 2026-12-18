import { invoiceToUBL } from "@peppol/utils/parsing/invoice/peppol-ubl-bis3/to-xml";
import { parseInvoiceFromXML } from "@peppol/utils/parsing/invoice/peppol-ubl-bis3/from-xml";
import { creditNoteToUBL } from "@peppol/utils/parsing/creditnote/peppol-ubl-bis3/to-xml";
import { parseCreditNoteFromXML } from "@peppol/utils/parsing/creditnote/peppol-ubl-bis3/from-xml";
import { invoiceDocumentType } from "@peppol/utils/type-repository/document-types/invoice";
import { creditNoteDocumentType } from "@peppol/utils/type-repository/document-types/creditNote";
import { ublCustomizationId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import type { DocumentCodec } from "@peppol/utils/type-repository/document-codecs/types";

// Plain EN 16931 declares no CIUS, so BT-24 is the standard alone. A French CIUS document
// declares the same value; it is only French when it travels over a French process, which
// the French codecs recognise from the detection context before this one is reached.
const customizationId = "urn:cen.eu:en16931:2017";
// BT-23 as the generic CII codec writes it.
const defaultProcessId = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";

const toText = (raw: string | Buffer) => (typeof raw === "string" ? raw : raw.toString("utf8"));

export const ublEn16931InvoiceCodec = {
  key: "ubl-en16931-invoice", // gitleaks:allow: a codec name, not a credential
  translatableTitle: "EN 16931 UBL Invoice",
  supportedDocumentTypes: [invoiceDocumentType],
  acceptsEmailEndpoint: true,

  encode: (document, context) =>
    invoiceToUBL({
      invoice: document,
      senderAddress: context.senderAddress,
      recipientAddress: context.recipientAddress,
      isDocumentValidationEnforced: context.isDocumentValidationEnforced,
      profile: { customizationId, processId: context.processId ?? defaultProcessId },
    }),

  decode: (raw) => parseInvoiceFromXML(toText(raw)),

  detectDocumentType: () => invoiceDocumentType,

  matchesXml: (document) =>
    document.Invoice !== undefined && ublCustomizationId(document.Invoice) === customizationId,
} satisfies DocumentCodec<[typeof invoiceDocumentType]>;

export const ublEn16931CreditnoteCodec = {
  key: "ubl-en16931-creditnote",
  translatableTitle: "EN 16931 UBL Credit Note",
  supportedDocumentTypes: [creditNoteDocumentType],
  acceptsEmailEndpoint: true,

  encode: (document, context) =>
    creditNoteToUBL({
      creditNote: document,
      senderAddress: context.senderAddress,
      recipientAddress: context.recipientAddress,
      isDocumentValidationEnforced: context.isDocumentValidationEnforced,
      profile: { customizationId, processId: context.processId ?? defaultProcessId },
    }),

  decode: (raw) => parseCreditNoteFromXML(toText(raw)),

  detectDocumentType: () => creditNoteDocumentType,

  matchesXml: (document) =>
    document.CreditNote !== undefined &&
    ublCustomizationId(document.CreditNote) === customizationId,
} satisfies DocumentCodec<[typeof creditNoteDocumentType]>;
