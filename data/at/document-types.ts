import { fetchArratechJson } from "./client";

export type ArratechDocumentType = {
  id: string;
  scheme?: string;
  value?: string;
  "document-type-id"?: string;
  "process-ids"?: Array<{
    scheme?: string;
    value?: string;
  }>;
};

/** How long the provider's list of document types is reused before it is read again. */
const DOCUMENT_TYPES_MAX_AGE_MS = 60 * 60 * 1000;

const cache = new Map<boolean, { items: Promise<ArratechDocumentType[]>; readAt: number }>();

/**
 * The document types the provider's SMP accepts, shared by concurrent callers. The
 * list is read again once it is older than `maxAgeMs`, and a read that fails is not
 * kept, so a passing outage does not refuse every registration until a restart.
 */
export function getArratechDocumentTypes(
  useTestNetwork: boolean,
  { maxAgeMs = DOCUMENT_TYPES_MAX_AGE_MS }: { maxAgeMs?: number } = {}
): Promise<ArratechDocumentType[]> {
  const cached = cache.get(useTestNetwork);
  if (cached && Date.now() - cached.readAt < maxAgeMs) {
    return cached.items;
  }

  const entry = {
    items: fetchArratechJson<{ items: ArratechDocumentType[] }>("/document_types", {
      method: "GET",
      useTestNetwork,
      signal: AbortSignal.timeout(30_000),
    }).then((result) => result.items),
    readAt: Date.now(),
  };
  cache.set(useTestNetwork, entry);
  entry.items.catch(() => {
    if (cache.get(useTestNetwork) === entry) {
      cache.delete(useTestNetwork);
    }
  });
  return entry.items;
}
