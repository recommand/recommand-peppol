import { franceCdarToXML } from "@peppol/utils/parsing/france-cdar/to-xml";
import { parseFranceCdarFromXML } from "@peppol/utils/parsing/france-cdar/from-xml";
import { frenchInvoicingCdarDocumentType } from "@peppol/utils/type-repository/document-types/frenchInvoicingCdar";
import { ciiGuidelineId } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import type { CodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";
import {
  assertFranceCdarProcessId,
  getFranceCdarProcessId,
} from "@peppol/utils/type-repository/peppol/france-process";

const guidelineId = "urn.cpro.gouv.fr:1p0:CDV:invoice";
// A platform's status on a lifecycle status message, such as its rejection of one
// (DGFiP external specifications, rule G7.14).
const lifecycleStatusGuidelineId = "urn.cpro.gouv.fr:1p0:CDV:messageCDV";
const regulatedProcessId = "urn:peppol:france:billing:regulated";
const nonRegulatedProcessId = "urn:peppol:france:billing:non-regulated";

export const franceCdarCodec: CodecWithPeppolBinding<
  [typeof frenchInvoicingCdarDocumentType]
> = {
  key: "france-cdar",
  translatableTitle: "France Invoice Lifecycle Status (CDAR)",

  supportedDocumentTypes: [frenchInvoicingCdarDocumentType],
  peppol: {
    docTypeId: "urn:un:unece:uncefact:data:standard:CrossDomainAcknowledgementAndResponse:100::CrossDomainAcknowledgementAndResponse##urn:peppol:france:billing:cdv:1.0::D22B",
    supportedProcessIds: [
      regulatedProcessId,
      nonRegulatedProcessId,
    ],
    smpRegistration: [
      {
        processId: regulatedProcessId,
        translatableTitle: "France Invoice Lifecycle Status (CDAR)",
      },
      {
        processId: nonRegulatedProcessId,
        translatableTitle: "France Invoice Lifecycle Status (CDAR) (Non-Regulated)",
      },
    ],
    // Only the regulated flows carry lifecycle statuses without a business process.
    resolveProcessId: (document) =>
      document.businessProcess
        ? getFranceCdarProcessId(document.businessProcess)
        : regulatedProcessId,
  },

  encode: (document, { processId }) => {
    if (processId !== undefined && document.businessProcess) {
      assertFranceCdarProcessId(processId, document.businessProcess);
    }
    return franceCdarToXML({
      franceCdar: document,
    });
  },

  decode: (raw) =>
    parseFranceCdarFromXML(typeof raw === "string" ? raw : raw.toString("utf8")),

  detectDocumentType: () => frenchInvoicingCdarDocumentType,

  // The guideline the document names is not the customization part of its doc type id,
  // and a CDAR may arrive inside a Standard Business Document envelope.
  matchesXml: (document) => {
    const documentGuidelineId = ciiGuidelineId(
      document.CrossDomainAcknowledgementAndResponse ??
        document.StandardBusinessDocument
          ?.CrossDomainAcknowledgementAndResponse
    );
    return (
      documentGuidelineId === guidelineId ||
      documentGuidelineId === lifecycleStatusGuidelineId
    );
  },
};

export default franceCdarCodec;
