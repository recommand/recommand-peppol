type SummaryInput = {
  direction: "incoming" | "outgoing";
  type: string;
  senderId: string;
  receiverId: string | null;
  emailRecipients?: string[] | null;
  parsed: unknown;
};

type ParsedParty =
  | {
      name?: string | null;
      vatNumber?: string | null;
      enterpriseNumber?: string | null;
      street?: string | null;
      city?: string | null;
      postalZone?: string | null;
      country?: string | null;
    }
  | null
  | undefined;

/** What the documents view knows of the other party, from the document itself. */
export type CounterpartyDetails = {
  name: string | null;
  address: string | null;
  vatNumber: string | null;
  enterpriseNumber: string | null;
  /** Postal address lines, without the country. */
  postalAddress: string[];
  country: string | null;
};

type ParsedBilling = {
  invoiceNumber?: string | null;
  creditNoteNumber?: string | null;
  currency?: string | null;
  seller?: ParsedParty;
  buyer?: ParsedParty;
  totals?: {
    taxExclusiveAmount?: string | number | null;
    taxInclusiveAmount?: string | number | null;
    payableAmount?: string | number | null;
  } | null;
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
  counterparty: CounterpartyDetails;
  amount: number | null;
  amountExcludingVat: number | null;
  amountDue: number | null;
  currency: string;
} {
  const parsed = (document.parsed ?? null) as ParsedBilling | null;
  const isBilling = BILLING_TYPES.includes(document.type);
  const isSelfBilling = SELF_BILLING_TYPES.includes(document.type);

  const sender = isBilling ? parsed?.seller : isSelfBilling ? parsed?.buyer : undefined;
  const receiver = isBilling ? parsed?.buyer : isSelfBilling ? parsed?.seller : undefined;
  const outgoing = document.direction === "outgoing";

  // The amount is the document's total including VAT. What is still to be paid can be
  // lower, down to zero for a prepaid invoice, so it is kept apart as `amountDue`.
  const amount = toAmount(parsed?.totals?.taxInclusiveAmount ?? parsed?.totals?.payableAmount);
  const party = outgoing ? receiver : sender;
  const counterpartyName = party?.name ?? null;
  const counterpartyAddress = outgoing
    ? document.receiverId ?? document.emailRecipients?.[0] ?? null
    : document.senderId;
  const cityLine = [party?.postalZone, party?.city].filter(Boolean).join(" ");

  return {
    number: parsed?.invoiceNumber ?? parsed?.creditNoteNumber ?? null,
    counterpartyName,
    counterpartyAddress,
    counterparty: {
      name: counterpartyName,
      address: counterpartyAddress,
      vatNumber: party?.vatNumber ?? null,
      enterpriseNumber: party?.enterpriseNumber ?? null,
      postalAddress: [party?.street, cityLine].filter((line): line is string => Boolean(line)),
      country: party?.country ?? null,
    },
    amount,
    amountExcludingVat: toAmount(parsed?.totals?.taxExclusiveAmount),
    amountDue: toAmount(parsed?.totals?.payableAmount),
    currency: parsed?.currency || "EUR",
  };
}

function toAmount(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}
