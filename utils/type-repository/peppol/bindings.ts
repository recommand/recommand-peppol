import type { ValidationProfile } from "@peppol/types/validation";
import { normalizeProcessId } from "@peppol/utils/parsing/process-id";
import { ciiD16bEn16931Codec, ciiD22bEn16931Codec } from "@peppol/utils/type-repository/document-codecs/cii/en16931";
import { detectXmlCodec } from "@peppol/utils/type-repository/document-codecs/detection";
import type {
  AnyDocumentCodec,
  AnyCodecWithPeppolBinding,
} from "@peppol/utils/type-repository/document-codecs/types";
import type { DetectionContext } from "@peppol/utils/type-repository/document-codecs/xml-detection";
import {
  documentCodecs,
  resolveDocumentCodec,
} from "@peppol/utils/type-repository/document-profiles";
import type { DocumentTypeKey } from "@peppol/utils/type-repository/document-types/keys";
import { resolvePeppolProcessIdCandidates } from "@peppol/utils/type-repository/peppol/processes";

export function hasPeppolBinding(codec: AnyDocumentCodec): codec is AnyCodecWithPeppolBinding {
  return codec.peppol !== undefined;
}

export const codecsWithPeppolBinding = documentCodecs.filter(hasPeppolBinding);

export function getPeppolCodec(key: string): AnyCodecWithPeppolBinding | undefined {
  return codecsWithPeppolBinding.find((codec) => codec.key === key);
}

/** The validation profile for a document transmitted under this doc type id, if it needs one. */
export function getValidationProfile(docTypeId: string): ValidationProfile | undefined {
  return getPeppolCodecByDocTypeId(docTypeId)?.validationProfile;
}

/** The doc type id is what an incoming transmission names, so reception looks up by it. */
export function getPeppolCodecByDocTypeId(docTypeId: string): AnyCodecWithPeppolBinding | undefined {
  return codecsWithPeppolBinding.find((codec) => codec.peppol.docTypeId === docTypeId);
}

/** The document type key is what an outgoing transmission names, so sending looks up by it. */
export function getPeppolCodecsForType(documentTypeKey: string): AnyCodecWithPeppolBinding[] {
  return codecsWithPeppolBinding.filter((codec) =>
    codec.supportedDocumentTypes.some((type) => type.key === documentTypeKey),
  );
}

export function detectPeppolCodec(xml: string, context: DetectionContext = {}) {
  return detectXmlCodec(codecsWithPeppolBinding, xml, context);
}

export function resolveTechnicalPair(docTypeId: string, processId?: string) {
  const id = docTypeId.trim().replace(/^busdox-docid-qns::/i, "");
  if (id === ciiD22bEn16931Codec.peppol.docTypeId) return null;
  if (id !== ciiD16bEn16931Codec.peppol.docTypeId) return { docTypeId, processId };

  const published = ciiD16bEn16931Codec.peppol.supportedProcessIds[0];
  if (processId !== undefined && normalizeProcessId(processId) !== published) return null;
  return { docTypeId: id, processId: published };
}

export function getPeppolProfilePairs(options: {
  documentProfile: string;
  documentType: DocumentTypeKey;
  operation: "peppolSend" | "peppolReceive" | "verify";
  processId?: string;
  document?: unknown;
}) {
  const { documentProfile, documentType, operation, document } = options;
  const codec = resolveDocumentCodec(documentProfile, documentType, operation);
  if (!codec || !hasPeppolBinding(codec)) return [];

  const { peppol } = codec;
  const requested =
    options.processId === undefined ? undefined : normalizeProcessId(options.processId);
  let processes = peppol.supportedProcessIds;
  if (operation === "peppolReceive") {
    processes = peppol.smpRegistration?.map(({ processId }) => processId) ?? [];
  } else if (operation === "peppolSend" && document !== undefined) {
    processes = resolvePeppolProcessIdCandidates(codec, document);
  }

  return processes
    .filter((processId) => requested === undefined || processId === requested)
    .map((processId) => ({ docTypeId: peppol.docTypeId, processId }));
}
