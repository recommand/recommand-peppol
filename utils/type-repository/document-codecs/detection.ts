import { documentCodecs } from "@peppol/utils/type-repository/document-profiles";
import type { AnyDocumentCodec } from "@peppol/utils/type-repository/document-codecs/types";
import {
  parseXmlForDetection,
  type DetectionContext,
} from "@peppol/utils/type-repository/document-codecs/xml-detection";

/**
 * The format a raw XML document is written in. When more than one format recognises it,
 * one that travels over the requested process wins, then the order of `codecsWithPeppolBinding`:
 * a plain EN 16931 CII is generic EN 16931, unless it is sent over a French billing process.
 */
export function detectXmlCodec<T extends AnyDocumentCodec>(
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
