import type { Party } from "@peppol/utils/parsing/invoice/schemas";
import type { SendDocument } from "@peppol/utils/parsing/send-document";

// The send-document page holds one copy of the document being edited. Every
// part of the form changes it with an updater that receives the latest state,
// never with a copy of the document taken at render time. A write built from
// such a copy replaces whatever changed since that render, which is how a
// keystroke, or a field filled in by a request that just returned, got lost.

export type Updater<T> = (prev: T) => T;

export type DocumentDraft = Record<string, any>;

function asDraft(document: SendDocument["document"] | undefined): DocumentDraft {
  return document && typeof document === "object" ? (document as DocumentDraft) : {};
}

// Fields the form fills in by itself. What it filled in last travels with
// each version of the document, so only a value the user changed counts as
// their input.
const FILLED_FIELDS = [
  "invoiceNumber",
  "creditNoteNumber",
  "issueDate",
  "dueDate",
  "paymentMeans",
] as const;
const filledValues = new WeakMap<DocumentDraft, Record<string, unknown>>();

/** Lifts an update of the structured document to an update of the whole form. */
export function updateFormDocument(
  update: Updater<DocumentDraft>
): Updater<Partial<SendDocument>> {
  // A draft does not satisfy any one document type's schema yet.
  return (prev) => {
    // A raw XML document is a string; a structured update never applies to it.
    if (typeof prev.document === "string") return prev;
    const draft = asDraft(prev.document);
    const next = update(draft);
    const filled = filledValues.get(draft);
    if (next !== draft && filled && !filledValues.has(next)) filledValues.set(next, filled);
    return { ...prev, document: next } as Partial<SendDocument>;
  };
}

/**
 * Marks an update as the form filling in defaults, such as the next number,
 * today's date or the company's account: the values it leaves in those fields
 * do not count as the user's input until the user changes them.
 */
export function fillDefaults(update: Updater<DocumentDraft>): Updater<DocumentDraft> {
  return (prev) => {
    const next = update(prev);
    if (next === prev) return prev;
    const filled = { ...filledValues.get(prev) };
    for (const field of FILLED_FIELDS) {
      if (next[field] !== prev[field]) filled[field] = next[field];
    }
    filledValues.set(next, filled);
    return next;
  };
}

export function setDocumentField(field: string, value: unknown): Updater<DocumentDraft> {
  return (prev) => ({ ...prev, [field]: value });
}

/**
 * Fills in the selected customer as the counterparty. A document that already
 * names that customer is returned unchanged, so selecting the same customer
 * again does not overwrite edits made to its details.
 */
export function applyCustomerParty(
  key: "buyer" | "seller",
  customer: Party
): Updater<DocumentDraft> {
  return (prev) => {
    const current = prev[key];
    if (
      current?.name === customer.name &&
      current?.street === customer.street &&
      current?.postalZone === customer.postalZone &&
      current?.country === customer.country
    ) {
      return prev;
    }
    return { ...prev, [key]: customer };
  };
}

/** What the form filled in for the sending company: the party, and the last number and IBAN it suggested. */
export type FilledCompanyDetails = {
  companyKey: "buyer" | "seller";
  iban: string | null;
  number: string | null;
  numberField: "creditNoteNumber" | "invoiceNumber";
};

/**
 * Drops what the form filled in for the sending company, for when another
 * company is chosen: its party, and the number and IBAN suggested for it
 * unless the user has changed them since. Without its party, the document is
 * sent with the details of the company that sends it.
 */
export const releaseCompanyDetails = ({
  companyKey,
  iban,
  number,
  numberField,
}: FilledCompanyDetails): Updater<DocumentDraft> => (prev) => {
  const paymentMeans: any[] = Array.isArray(prev.paymentMeans) ? prev.paymentMeans : [];
  const isFilledNumber = number !== null && (prev[numberField] || "").trim() === number;
  const isFilledIban =
    iban !== null && typeof paymentMeans[0]?.iban === "string" && paymentMeans[0].iban.trim() === iban;
  if (!(companyKey in prev) && !isFilledNumber && !isFilledIban) {
    return prev;
  }

  const { [companyKey]: _released, ...rest } = prev;

  return {
    ...rest,
    ...(isFilledNumber ? { [numberField]: "" } : {}),
    ...(isFilledIban
      ? { paymentMeans: paymentMeans.map((entry, index) => (index === 0 ? { ...entry, iban: "" } : entry)) }
      : {}),
  };
};

/** Changes the options of the generated PDF, and nothing once it's turned off. */
export function updatePdfGeneration(
  change: Partial<NonNullable<SendDocument["pdfGeneration"]>>
): Updater<Partial<SendDocument>> {
  return (prev) =>
    prev.pdfGeneration?.enabled
      ? { ...prev, pdfGeneration: { ...prev.pdfGeneration, ...change } }
      : prev;
}

/** The request the form adds up to: what is sent, and what the API panel shows. */
export function toSendPayload(form: Partial<SendDocument>): Partial<SendDocument> {
  return {
    ...form,
    recipient: typeof form.recipient === "string" ? form.recipient.trim() || null : form.recipient,
  } as Partial<SendDocument>;
}

function hasText(value: unknown) {
  return typeof value === "string" && value.trim().length > 0;
}

function isEmpty(value: unknown) {
  return (
    value == null ||
    (typeof value === "string" && !value.trim()) ||
    (Array.isArray(value) && value.length === 0)
  );
}

function isUserValue(draft: DocumentDraft, field: (typeof FILLED_FIELDS)[number]) {
  const filled = filledValues.get(draft);
  if (filled && field in filled) {
    return JSON.stringify(draft[field]) !== JSON.stringify(filled[field]);
  }
  return !isEmpty(draft[field]);
}

/**
 * Whether the form holds something the user entered, as opposed to what the
 * form fills in by itself (see `fillDefaults`): the next number, the dates,
 * the sending company and its account.
 */
export function hasUserInput(form: Partial<SendDocument>, counterparty: "buyer" | "seller"): boolean {
  if (hasText(form.recipient) || form.email || form.pdfGeneration?.enabled || form.language) return true;
  if (hasText(form.doctypeId) || hasText(form.processId)) return true;
  const document = form.document;
  if (typeof document === "string") return hasText(document);
  if (!document || typeof document !== "object") return false;
  const draft = document as DocumentDraft;
  if (["lines", "attachments", "invoiceReferences"].some((key) => Array.isArray(draft[key]) && draft[key].length > 0)) {
    return true;
  }
  if (["buyerReference", "purchaseOrderReference", "note"].some((key) => hasText(draft[key]))) return true;
  if (draft.vat && typeof draft.vat === "object" && hasText(draft.vat.exemptionReason)) return true;
  if (FILLED_FIELDS.some((field) => isUserValue(draft, field))) return true;
  const party = draft[counterparty];
  return !!party && typeof party === "object" && Object.values(party).some(hasText);
}
