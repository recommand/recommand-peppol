import { frenchRegulatedInvoiceToCII } from "@peppol/utils/parsing/invoice/cii-d22b-france-regulated/to-xml";
import { parseFrenchRegulatedInvoiceFromCII } from "@peppol/utils/parsing/invoice/cii-d22b-france-regulated/from-xml";
import { frenchRegulatedCreditNoteToCII } from "@peppol/utils/parsing/creditnote/cii-d22b-france-regulated/to-xml";
import { parseFrenchRegulatedCreditNoteFromCII } from "@peppol/utils/parsing/creditnote/cii-d22b-france-regulated/from-xml";
import { invoiceDocumentType } from "../document-types/invoice";
import { creditNoteDocumentType } from "../document-types/creditNote";
import { ciiDocumentType } from "./cii-document-type";
import { ciiGuidelineId } from "./xml-detection";
import type { DocumentFormat } from "./types";
import {
  assertFranceBillingProcessId,
  FRANCE_EXTENDED_CUSTOMIZATION_ID,
  isFranceExtendedCustomizationId,
  withFranceBusinessProcess,
} from "./france-process";

const docTypeId =
  "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100::CrossIndustryInvoice##urn:cen.eu:en16931:2017#conformant#urn:peppol:france:billing:extended:1.0::D22B";

const regulatedProcessId = "urn:peppol:france:billing:regulated";
const nonRegulatedProcessId = "urn:peppol:france:billing:non-regulated";

export const ciiD22bFranceExtendedFormat: DocumentFormat<
  [typeof invoiceDocumentType, typeof creditNoteDocumentType]
> = {
  key: "cii-d22b-france-extended",
  translatableTitle: "France CII Invoice + Credit Note Extended",

  docTypeId,
  supportedDocumentTypes: [invoiceDocumentType, creditNoteDocumentType],
  // The doc type, not BT-24, decides which French rules apply.
  validationProfile: "fr-extended",
  supportedProcessIds: [regulatedProcessId, nonRegulatedProcessId],
  smpRegistration: [
    {
      processId: regulatedProcessId,
      translatableTitle: "France CII Invoice + Credit Note Extended",
    },
    {
      processId: nonRegulatedProcessId,
      translatableTitle:
        "France CII Invoice + Credit Note Extended (Non-Regulated)",
    },
  ],

  encode: (document, processId, context) => {
    assertFranceBillingProcessId(
      processId,
      document.countrySpecific?.businessProcess,
    );
    return "creditNoteNumber" in document
      ? frenchRegulatedCreditNoteToCII({
          creditNote: document,
          senderAddress: context.senderAddress,
          recipientAddress: context.recipientAddress,
          isDocumentValidationEnforced: context.isDocumentValidationEnforced,
          profile: { customizationId: FRANCE_EXTENDED_CUSTOMIZATION_ID, processId },
        })
      : frenchRegulatedInvoiceToCII({
          invoice: document,
          senderAddress: context.senderAddress,
          recipientAddress: context.recipientAddress,
          isDocumentValidationEnforced: context.isDocumentValidationEnforced,
          profile: { customizationId: FRANCE_EXTENDED_CUSTOMIZATION_ID, processId },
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

  isFormat: (document) =>
    isFranceExtendedCustomizationId(ciiGuidelineId(document.CrossIndustryInvoice)),
};

export default ciiD22bFranceExtendedFormat;
