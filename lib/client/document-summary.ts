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

type ParsedBusinessDocument = {
  invoiceNumber?: string | null;
  creditNoteNumber?: string | null;
  orderNumber?: string | null;
  orderResponseNumber?: string | null;
  despatchAdviceNumber?: string | null;
  currency?: string | null;
  seller?: ParsedParty;
  buyer?: ParsedParty;
  despatchParty?: ParsedParty;
  consignee?: ParsedParty;
  totals?: {
    taxExclusiveAmount?: string | number | null;
    taxInclusiveAmount?: string | number | null;
    payableAmount?: string | number | null;
  } | null;
};

type PartyField = "seller" | "buyer" | "despatchParty" | "consignee";

/**
 * Which party of a document sends it and which receives it, as `extractCounterparties`
 * of the document type registry has it. Client bundles cannot import the registry.
 */
const PARTY_FIELDS: Record<string, { sender: PartyField; receiver: PartyField }> = {
  invoice: { sender: "seller", receiver: "buyer" },
  creditNote: { sender: "seller", receiver: "buyer" },
  // Self-billing reverses the roles: the buyer issues the document.
  selfBillingInvoice: { sender: "buyer", receiver: "seller" },
  selfBillingCreditNote: { sender: "buyer", receiver: "seller" },
  order: { sender: "buyer", receiver: "seller" },
  orderResponse: { sender: "seller", receiver: "buyer" },
  despatchAdvice: { sender: "despatchParty", receiver: "consignee" },
};

/**
 * What the documents view shows of a document: its number, the parties and the
 * amount.
 */
export function getDocumentSummary(document: SummaryInput): {
  number: string | null;
  senderName: string | null;
  receiverName: string | null;
  counterpartyName: string | null;
  counterpartyAddress: string | null;
  counterparty: CounterpartyDetails;
  amount: number | null;
  amountExcludingVat: number | null;
  amountDue: number | null;
  currency: string;
} {
  const parsed = (document.parsed ?? null) as ParsedBusinessDocument | null;
  const fields = PARTY_FIELDS[document.type];
  const sender = fields && parsed?.[fields.sender];
  const receiver = fields && parsed?.[fields.receiver];
  const outgoing = document.direction === "outgoing";

  // The amount is the document's total including VAT. What is still to be paid can be
  // lower, down to zero for a prepaid invoice, so it is kept apart as `amountDue`. An
  // order asks for no payment, so it has a total and nothing due.
  const amount = toAmount(parsed?.totals?.taxInclusiveAmount ?? parsed?.totals?.payableAmount);
  const party = outgoing ? receiver : sender;
  const counterpartyName = party?.name ?? null;
  const counterpartyAddress = outgoing
    ? document.receiverId ?? document.emailRecipients?.[0] ?? null
    : document.senderId;
  const cityLine = [party?.postalZone, party?.city].filter(Boolean).join(" ");

  return {
    number:
      parsed?.invoiceNumber ??
      parsed?.creditNoteNumber ??
      parsed?.orderNumber ??
      parsed?.orderResponseNumber ??
      parsed?.despatchAdviceNumber ??
      null,
    senderName: sender?.name ?? null,
    receiverName: receiver?.name ?? null,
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
    amountDue: document.type === "order" ? null : toAmount(parsed?.totals?.payableAmount),
    currency: parsed?.currency || "EUR",
  };
}

function toAmount(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}
