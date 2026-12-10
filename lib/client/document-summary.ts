type SummaryInput = {
  direction: "incoming" | "outgoing";
  type: string;
  senderId: string;
  receiverId: string | null;
  emailRecipients?: string[] | null;
  parsed: unknown;
};

type ParsedParty = { name?: string | null } | null | undefined;

type ParsedBilling = {
  invoiceNumber?: string | null;
  creditNoteNumber?: string | null;
  currency?: string | null;
  seller?: ParsedParty;
  buyer?: ParsedParty;
  totals?: { taxInclusiveAmount?: string | number | null; payableAmount?: string | number | null } | null;
};

const BILLING_TYPES = ["invoice", "creditNote"];
const SELF_BILLING_TYPES = ["selfBillingInvoice", "selfBillingCreditNote"];

/**
 * What the documents view shows of a document: its number, the other party and the
 * amount. For billing documents the seller sends; for self-billing documents the
 * buyer does.
 */
export function getDocumentSummary(document: SummaryInput): {
  number: string | null;
  counterpartyName: string | null;
  counterpartyAddress: string | null;
  amount: number | null;
  currency: string;
} {
  const parsed = (document.parsed ?? null) as ParsedBilling | null;
  const isBilling = BILLING_TYPES.includes(document.type);
  const isSelfBilling = SELF_BILLING_TYPES.includes(document.type);

  const sender = isBilling ? parsed?.seller : isSelfBilling ? parsed?.buyer : undefined;
  const receiver = isBilling ? parsed?.buyer : isSelfBilling ? parsed?.seller : undefined;
  const outgoing = document.direction === "outgoing";

  const rawAmount = parsed?.totals?.payableAmount ?? parsed?.totals?.taxInclusiveAmount ?? null;
  const amount = rawAmount === null || rawAmount === undefined ? null : Number(rawAmount);

  return {
    number: parsed?.invoiceNumber ?? parsed?.creditNoteNumber ?? null,
    counterpartyName: (outgoing ? receiver?.name : sender?.name) ?? null,
    counterpartyAddress: outgoing
      ? document.receiverId ?? document.emailRecipients?.[0] ?? null
      : document.senderId,
    amount: amount !== null && Number.isFinite(amount) ? amount : null,
    currency: parsed?.currency || "EUR",
  };
}

export function formatAmount(amount: number, currency: string, language: string): string {
  try {
    return new Intl.NumberFormat(language, { style: "currency", currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

/** The time for a document from today, otherwise the day. */
export function formatDocumentTime(date: Date, language: string, now = new Date()): string {
  const sameDay = date.toDateString() === now.toDateString();
  return sameDay
    ? date.toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    : date.toLocaleDateString(language, { day: "numeric", month: "short" });
}
