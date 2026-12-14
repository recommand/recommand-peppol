import type { ValidationProfile } from "@peppol/types/validation";
import {
  isCountrySpecificProcessIdAllowed,
  resolveCountrySpecificProcessId,
} from "@peppol/utils/parsing/country-specific/process";
import { parseXmlForDetection, type DetectionContext } from "./xml-detection";
import type { AnyDocumentCodec, AnyPeppolCodec } from "./types";
import { documentCodecs, peppolCodecs } from "../document-profiles/registry";

export function getPeppolCodec(key: string): AnyPeppolCodec | undefined {
  return peppolCodecs.find((codec) => codec.key === key);
}

/** The validation profile for a document transmitted under this doc type id, if it needs one. */
export function getValidationProfile(docTypeId: string): ValidationProfile | undefined {
  return getPeppolCodecByDocTypeId(docTypeId)?.validationProfile;
}

/** The doc type id is what an incoming transmission names, so reception looks up by it. */
export function getPeppolCodecByDocTypeId(
  docTypeId: string
): AnyPeppolCodec | undefined {
  return peppolCodecs.find((codec) => codec.peppol.docTypeId === docTypeId);
}

/** The document type key is what an outgoing transmission names, so sending looks up by it. */
export function getPeppolCodecsForType(documentTypeKey: string): AnyPeppolCodec[] {
  return peppolCodecs.filter((codec) => codec.supportedDocumentTypes.some((type) => type.key === documentTypeKey));
}

export function resolvePeppolProcessId(
  codec: AnyPeppolCodec,
  document: unknown
): string {
  return (
    codec.peppol.resolveProcessId?.(document) ??
    resolveCountrySpecificProcessId(codec.peppol.supportedProcessIds[0], document)
  );
}

/**
 * Every process id the format may send this document over, most preferred first: the one
 * the document itself selects, then the remaining declared ones in the order the format
 * states them, which is the order they are to be preferred in. A format that resolves the
 * process from the document offers no alternatives — the resolved one is the only process
 * that matches what the document says it is.
 */
export function resolvePeppolProcessIdCandidates(
  codec: AnyPeppolCodec,
  document: unknown
): string[] {
  const resolved = codec.peppol.resolveProcessId?.(document);
  if (resolved) return [resolved];

  const preferred = resolveCountrySpecificProcessId(
    codec.peppol.supportedProcessIds[0],
    document
  );
  return [
    preferred,
    ...codec.peppol.supportedProcessIds.filter(
      (processId) =>
        processId !== preferred &&
        isCountrySpecificProcessIdAllowed(processId, document)
    ),
  ];
}

/**
 * The format a raw XML document is written in. When more than one format recognises it,
 * one that travels over the requested process wins, then the order of `peppolCodecs`:
 * a plain EN 16931 CII is generic EN 16931, unless it is sent over a French billing process.
 */
function detectXmlCodec<T extends AnyDocumentCodec>(
  codecs: readonly T[],
  xml: string,
  context: DetectionContext,
): T | undefined {
  const parsed = parseXmlForDetection(xml);
  if (!parsed) return undefined;
  const matches = codecs.filter((codec) => codec.matchesXml?.(parsed, context));
  const { processId } = context;
  return (
    (processId
      ? matches.find((codec) => codec.peppol?.supportedProcessIds.includes(processId))
      : undefined) ?? matches[0]
  );
}

export function detectDocumentCodec(xml: string, context: DetectionContext = {}) {
  return detectXmlCodec(documentCodecs, xml, context);
}

export function detectPeppolCodec(xml: string, context: DetectionContext = {}) {
  return detectXmlCodec(peppolCodecs, xml, context);
}
