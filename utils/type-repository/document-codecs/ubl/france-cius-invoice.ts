import { frenchRegulatedInvoiceToUBL } from "@peppol/utils/parsing/invoice/ubl-france-regulated/to-xml";
import { parseFrenchRegulatedInvoiceFromUBL } from "@peppol/utils/parsing/invoice/ubl-france-regulated/from-xml";
import { invoiceDocumentType } from "@peppol/utils/type-repository/document-types/invoice";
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

export const ublFranceCiusInvoiceCodec: CodecWithPeppolBinding<
  [typeof invoiceDocumentType]
> = {
  key: "ubl-france-cius-invoice",
  translatableTitle: "France UBL Invoice CIUS",

  supportedDocumentTypes: [invoiceDocumentType],
  // A French CIUS document may declare plain EN 16931 in BT-24, so only the doc type says the French rules apply.
  validationProfile: "fr-cius",
  peppol: {
    docTypeId: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:peppol:france:billing:cius:1.0::2.1",
    supportedProcessIds: [
      regulatedProcessId,
      nonRegulatedProcessId,
    ],
    smpRegistration: [
      {
        processId: regulatedProcessId,
        translatableTitle: "France UBL Invoice CIUS",
      },
      {
        processId: nonRegulatedProcessId,
        translatableTitle: "France UBL Invoice CIUS (Non-Regulated)",
      },
    ],
  },

  encode: (document, context) => {
    const processId = resolveFranceBillingProcessId(
      context.processId,
      document.countrySpecific?.businessProcess,
    );
    return frenchRegulatedInvoiceToUBL({
      invoice: document,
      senderAddress: context.senderAddress,
      recipientAddress: context.recipientAddress,
      isDocumentValidationEnforced: context.isDocumentValidationEnforced,
      profile: { customizationId: FRANCE_CIUS_CUSTOMIZATION_ID, processId },
    });
  },

  decode: (raw, processId) =>
    withFranceBusinessProcess(
      parseFrenchRegulatedInvoiceFromUBL(typeof raw === "string" ? raw : raw.toString("utf8")),
      processId,
    ),

  detectDocumentType: () => invoiceDocumentType,

  matchesXml: (document, context) =>
    isFranceCiusCustomizationId(ublCustomizationId(document.Invoice), context),
};

export default ublFranceCiusInvoiceCodec;
