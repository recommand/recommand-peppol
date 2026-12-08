// Mollie, for the €0.01 iDEAL payment of a Dutch company verification. This is not
// billing, which the admin package does with its own client: the payment is only
// proof that the representative can pay from the company's bank account. It uses
// MOLLIE_VERIFICATION_API_KEY, which is only read once a payment is needed. Give it
// the key of a separate Mollie profile, not billing's, so that these payments stay
// out of billing's payment list and settlements.

const MOLLIE_ENDPOINT = "https://api.mollie.com/v2";
const REQUEST_TIMEOUT_MS = 10_000;

/** The parts of a Mollie payment we read. */
export type MolliePayment = {
  id: string;
  status: string;
  metadata?: unknown;
  details?: {
    /** The account holder's name, as the bank gives it. */
    consumerName?: string | null;
  } | null;
  _links?: { checkout?: { href: string } | null };
};

export type CreateMolliePayment = {
  /** In euro, as Mollie writes it: "0.01". */
  amount: string;
  description: string;
  method: string;
  redirectUrl: string;
  webhookUrl?: string;
  metadata: Record<string, string>;
};

function apiKey(): string {
  const key = process.env.MOLLIE_VERIFICATION_API_KEY;
  if (!key) {
    throw new Error("MOLLIE_VERIFICATION_API_KEY environment variable is not set");
  }
  return key;
}

async function fetchMollie(path: string, init: RequestInit, fetchImpl: typeof fetch): Promise<Response> {
  return fetchImpl(`${MOLLIE_ENDPOINT}${path}`, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${apiKey()}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

export async function createMolliePayment(
  payment: CreateMolliePayment,
  { fetch: fetchImpl = fetch }: { fetch?: typeof fetch } = {}
): Promise<MolliePayment> {
  const response = await fetchMollie(
    "/payments",
    {
      method: "POST",
      body: JSON.stringify({
        amount: { currency: "EUR", value: payment.amount },
        description: payment.description,
        method: payment.method,
        redirectUrl: payment.redirectUrl,
        ...(payment.webhookUrl && { webhookUrl: payment.webhookUrl }),
        metadata: payment.metadata,
      }),
    },
    fetchImpl
  );
  if (!response.ok) {
    throw new Error(`Mollie refused to create the payment: HTTP ${response.status} ${await response.text().catch(() => "")}`);
  }
  return (await response.json()) as MolliePayment;
}

/** A payment by its id, or null when Mollie does not know it under our key. */
export async function getMolliePayment(
  paymentId: string,
  { fetch: fetchImpl = fetch }: { fetch?: typeof fetch } = {}
): Promise<MolliePayment | null> {
  const response = await fetchMollie(`/payments/${encodeURIComponent(paymentId)}`, { method: "GET" }, fetchImpl);
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Mollie could not read payment ${paymentId}: HTTP ${response.status}`);
  }
  return (await response.json()) as MolliePayment;
}
