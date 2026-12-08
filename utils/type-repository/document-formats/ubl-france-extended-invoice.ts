import { frenchRegulatedInvoiceToUBL } from "@peppol/utils/parsing/invoice/ubl-france-regulated/to-xml";
import { parseFrenchRegulatedInvoiceFromUBL } from "@peppol/utils/parsing/invoice/ubl-france-regulated/from-xml";
import { invoiceDocumentType } from "../document-types/invoice";
import { ublCustomizationId } from "./xml-detection";
import type { DocumentFormat } from "./types";
import {
  assertFranceBillingProcessId,
  FRANCE_EXTENDED_CUSTOMIZATION_ID,
  isFranceExtendedCustomizationId,
  withFranceBusinessProcess,
} from "./france-process";

const docTypeId =
  "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#conformant#urn:peppol:france:billing:extended:1.0::2.1";

const regulatedProcessId = "urn:peppol:france:billing:regulated";
const nonRegulatedProcessId = "urn:peppol:france:billing:non-regulated";

export const ublFranceExtendedInvoiceFormat: DocumentFormat<
  [typeof invoiceDocumentType]
> = {
  key: "ubl-france-extended-invoice",
  translatableTitle: "France UBL Invoice Extended",

  docTypeId,
  supportedDocumentTypes: [invoiceDocumentType],
  // The doc type, not BT-24, decides which French rules apply.
  validationProfile: "fr-extended",
  supportedProcessIds: [regulatedProcessId, nonRegulatedProcessId],
  smpRegistration: [
    {
      processId: regulatedProcessId,
      translatableTitle: "France UBL Invoice Extended",
    },
    {
      processId: nonRegulatedProcessId,
      translatableTitle: "France UBL Invoice Extended (Non-Regulated)",
    },
  ],

  encode: (document, processId, context) => {
    assertFranceBillingProcessId(
      processId,
      document.countrySpecific?.businessProcess,
    );
    return frenchRegulatedInvoiceToUBL({
      invoice: document,
      senderAddress: context.senderAddress,
      recipientAddress: context.recipientAddress,
      isDocumentValidationEnforced: context.isDocumentValidationEnforced,
      profile: { customizationId: FRANCE_EXTENDED_CUSTOMIZATION_ID, processId },
    });
  },

  decode: (raw, processId) =>
    withFranceBusinessProcess(
      parseFrenchRegulatedInvoiceFromUBL(typeof raw === "string" ? raw : raw.toString("utf8")),
      processId,
    ),

  detectDocumentType: () => invoiceDocumentType,

  isFormat: (document) =>
    isFranceExtendedCustomizationId(ublCustomizationId(document.Invoice)),
};

export default ublFranceExtendedInvoiceFormat;
