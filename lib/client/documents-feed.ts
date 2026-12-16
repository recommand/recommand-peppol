export const DOCUMENTS_LIST_ID = "documents";

/**
 * Appends an incoming batch of documents to the already-loaded list without
 * introducing duplicates. If an incoming document's ID is already present
 * (for example after a concurrent change), its entry is updated in place so
 * row order stays stable and every ID appears at most once.
 */
export function mergeDocumentPages<T extends { id: string }>(
  existing: readonly T[],
  incoming: readonly T[]
): T[] {
  if (incoming.length === 0) return existing.slice();
  if (existing.length === 0) {
    const seen = new Set<string>();
    const unique: T[] = [];
    for (const item of incoming) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      unique.push(item);
    }
    return unique;
  }

  const indexById = new Map<string, number>();
  const merged = existing.slice();
  for (let i = 0; i < merged.length; i++) {
    indexById.set(merged[i].id, i);
  }

  for (const item of incoming) {
    const existingIndex = indexById.get(item.id);
    if (existingIndex !== undefined) {
      merged[existingIndex] = item;
    } else {
      indexById.set(item.id, merged.length);
      merged.push(item);
    }
  }

  return merged;
}

/**
 * Removes documents matching `idsToRemove` from the loaded list and reports
 * how many were actually present, so total counts stay accurate.
 */
export function removeDocumentsByIds<T extends { id: string }>(
  existing: readonly T[],
  idsToRemove: ReadonlySet<string>
): { documents: T[]; removedCount: number } {
  if (idsToRemove.size === 0 || existing.length === 0) {
    return { documents: existing.slice(), removedCount: 0 };
  }
  const next: T[] = [];
  let removedCount = 0;
  for (const item of existing) {
    if (idsToRemove.has(item.id)) {
      removedCount += 1;
    } else {
      next.push(item);
    }
  }
  return { documents: next, removedCount };
}
