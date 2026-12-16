import { facturXContainer } from "@peppol/utils/type-repository/document-codecs/pdf/facturx-container";
import { frenchRegulatedInvoiceToCII } from "@peppol/utils/parsing/invoice/cii-d22b-france-regulated/to-xml";
import { parseFrenchRegulatedInvoiceFromCII } from "@peppol/utils/parsing/invoice/cii-d22b-france-regulated/from-xml";
import { frenchRegulatedCreditNoteToCII } from "@peppol/utils/parsing/creditnote/cii-d22b-france-regulated/to-xml";
import { parseFrenchRegulatedCreditNoteFromCII } from "@peppol/utils/parsing/creditnote/cii-d22b-france-regulated/from-xml";
import { invoiceDocumentType } from "@peppol/utils/type-repository/document-types/invoice";
import { creditNoteDocumentType } from "@peppol/utils/type-repository/document-types/creditNote";
import { ciiDocumentType } from "@peppol/utils/type-repository/document-codecs/cii/document-type";
import type { CodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";
import { resolveFranceBillingProcessId, withFranceBusinessProcess } from "@peppol/utils/type-repository/peppol/france-process";

const docTypeId =
  "urn:peppol:doctype:pdf+xml##urn:cen.eu:en16931:2017#conformant#urn:peppol:france:billing:Factur-X:1.0::D22B";

const regulatedProcessId = "urn:peppol:france:billing:regulated";
const nonRegulatedProcessId = "urn:peppol:france:billing:non-regulated";
const customizationId = "urn:cen.eu:en16931:2017";

export const facturXFranceCodec: CodecWithPeppolBinding<
  [typeof invoiceDocumentType, typeof creditNoteDocumentType]
> = {
  key: "facturx-france",
  translatableTitle: "France Factur-X Invoice + Credit Note",

  supportedDocumentTypes: [invoiceDocumentType, creditNoteDocumentType],
  // The CII declares plain EN 16931, so the French rules apply only when asked for.
  validationProfile: "fr-facturx",
  peppol: {
    docTypeId,
    supportedProcessIds: [regulatedProcessId, nonRegulatedProcessId],
    smpRegistration: [
      {
        processId: regulatedProcessId,
        translatableTitle: "France Factur-X Invoice + Credit Note",
      },
      {
        processId: nonRegulatedProcessId,
        translatableTitle:
          "France Factur-X Invoice + Credit Note (Non-Regulated)",
      },
    ],
  },

  encode: (document, context) => {
    const processId = resolveFranceBillingProcessId(
      context.processId,
      document.countrySpecific?.businessProcess,
    );
    return "creditNoteNumber" in document
      ? frenchRegulatedCreditNoteToCII({
          creditNote: document,
          senderAddress: context.senderAddress,
          recipientAddress: context.recipientAddress,
          isDocumentValidationEnforced: context.isDocumentValidationEnforced,
          profile: { customizationId, processId },
        })
      : frenchRegulatedInvoiceToCII({
          invoice: document,
          senderAddress: context.senderAddress,
          recipientAddress: context.recipientAddress,
          isDocumentValidationEnforced: context.isDocumentValidationEnforced,
          profile: { customizationId, processId },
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

  // The container is the PDF, but `decode` and this both read the CII inside it, so a
  // caller unwraps first and asks afterwards.
  detectDocumentType: (raw) =>
    ciiDocumentType(typeof raw === "string" ? raw : raw.toString("utf8")),

  // No `matchesXml`: the CII inside the container declares plain EN 16931, which is what
  // `cii-d22b-en16931` recognises. Factur-X is reachable by doc type id only.

  container: facturXContainer,
};

export default facturXFranceCodec;
