import type { TranslationFunction } from "@core/lib/translations";

/**
 * Says what is attached to a document notification, such as
 * "INV-001.pdf and UBL attached". The UBL file is named by its format rather
 * than its filename, which repeats the document number.
 */
export function attachmentNote(t: TranslationFunction, names: string[] | undefined): string | undefined {
  if (!names || names.length === 0) return undefined;
  const hasUbl = names.some((name) => name.toLowerCase().endsWith(".xml"));
  const files = names.filter((name) => !name.toLowerCase().endsWith(".xml"));
  if (files.length === 0) return t`UBL attached`;
  const list = files.join(", ");
  return hasUbl ? t`${list} and UBL attached` : t`Attached: ${list}`;
}
