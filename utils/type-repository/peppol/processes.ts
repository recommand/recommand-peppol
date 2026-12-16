import {
  isCountrySpecificProcessIdAllowed,
  resolveCountrySpecificProcessId,
} from "@peppol/utils/parsing/country-specific/process";
import type { AnyCodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";

export function resolvePeppolProcessId(codec: AnyCodecWithPeppolBinding, document: unknown): string {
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
  codec: AnyCodecWithPeppolBinding,
  document: unknown,
): string[] {
  const resolved = codec.peppol.resolveProcessId?.(document);
  if (resolved) return [resolved];

  const preferred = resolveCountrySpecificProcessId(codec.peppol.supportedProcessIds[0], document);
  return [
    preferred,
    ...codec.peppol.supportedProcessIds.filter(
      (processId) =>
        processId !== preferred && isCountrySpecificProcessIdAllowed(processId, document),
    ),
  ];
}
