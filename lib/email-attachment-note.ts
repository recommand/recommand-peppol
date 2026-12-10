import type { TranslationFunction } from "@core/lib/translations";

/**
 * Says what is attached to a document notification, such as
 * "INV-001.pdf and UBL attached". The document's own XML, named by
 * `documentXmlName`, is called by its format rather than its filename, which
 * repeats the document number. Any other XML file is an attachment like the
 * rest and is listed by name, as it need not be UBL.
 */
export function attachmentNote(
  t: TranslationFunction,
  names: string[] | undefined,
  documentXmlName?: string,
): string | undefined {
  if (!names || names.length === 0) return undefined;
  // An embedded attachment may carry the same name; the document's XML is added after those.
  const ublIndex = documentXmlName ? names.lastIndexOf(documentXmlName) : -1;
  const hasUbl = ublIndex !== -1;
  const files = names.filter((_, index) => index !== ublIndex);
  if (files.length === 0) return t`UBL attached`;
  const list = files.join(", ");
  return hasUbl ? t`${list} and UBL attached` : t`Attached: ${list}`;
}
