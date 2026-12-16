import { getCiiTypeCode } from "@peppol/utils/parsing/cii-d22b/type-code";
import { invoiceDocumentType } from "@peppol/utils/type-repository/document-types/invoice";
import { creditNoteDocumentType } from "@peppol/utils/type-repository/document-types/creditNote";

/**
 * The UNTDID 1001 codes that make a CII document a credit note: the credit note codes
 * EN 16931 allows, and the corrective credit notes XP Z12-012 adds for France (502,
 * 503). We write 381; the others reach us from other senders.
 */
const CREDIT_NOTE_TYPE_CODES: ReadonlySet<string> = new Set([
  "81", "83", "261", "262", "296", "308", "381", "396", "420", "458", "502", "503", "532",
]);

/**
 * Every CII format writes an invoice and a credit note under one document type
 * identifier and tells them apart by `ram:TypeCode`. A credit note code reads as a
 * credit note and any other code as an invoice, which is where the legacy dispatch
 * lands too — `getCiiDocumentType` answers "unknown" and `parseDocument` falls back
 * to the first handler registered for the identifier, the invoice one.
 *
 * Shared rather than repeated per format: the rule belongs to the syntax, so the four
 * CII entries must not be able to drift apart on it.
 */
export function ciiDocumentType(
  xml: string
): typeof invoiceDocumentType | typeof creditNoteDocumentType {
  const typeCode = getCiiTypeCode(xml);
  return typeCode !== null && CREDIT_NOTE_TYPE_CODES.has(typeCode)
    ? creditNoteDocumentType
    : invoiceDocumentType;
}
