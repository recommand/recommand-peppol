import { companyVerificationLog } from "@peppol/db/schema";
import { db } from "@recommand/db";
import { and, eq, sql } from "drizzle-orm";
import { UserFacingError } from "@peppol/utils/util";
import { createMolliePayment, getMolliePayment, type MolliePayment } from "./mollie/client";
import { isPlayground } from "./teams";
import type { CompanyVerificationLog } from "./company-verification";
import type { Company } from "./companies";

// A Dutch company shows that the representative may act for it by paying €0.01 with
// iDEAL from the company's bank account: the Dutch check after the identity check
// compares the payer's name with the company's name (see
// representative-checks/netherlands.ts). The payment belongs to one verification
// session, and a new session takes a new payment. It is no part of billing.

/** The verification payment as the session keeps it. */
export type VerificationPayment = {
  /** Mollie's payment id. */
  id: string;
  /** Mollie's status: open, pending, paid, canceled, expired or failed. */
  status: string;
  /** The account holder's name, once paid. */
  payerName: string | null;
};

const FAILED_PAYMENT_STATUSES = ["canceled", "expired", "failed"];
const FINAL_PAYMENT_STATUSES = ["paid", ...FAILED_PAYMENT_STATUSES];
const MOLLIE_PAYMENT_ID = /^tr_[A-Za-z0-9]+$/;

export type VerificationPaymentDependencies = {
  createPayment: typeof createMolliePayment;
  getPayment: typeof getMolliePayment;
};

const defaultDependencies: VerificationPaymentDependencies = {
  createPayment: (payment) => createMolliePayment(payment),
  getPayment: (paymentId) => getMolliePayment(paymentId),
};

/** Whether a company verifies with a payment: Dutch companies, outside playgrounds. */
export function requiresVerificationPayment(company: Pick<Company, "country">, teamIsPlayground: boolean): boolean {
  return company.country === "NL" && !teamIsPlayground;
}

function toVerificationPayment(payment: MolliePayment): VerificationPayment {
  return {
    id: payment.id,
    status: payment.status,
    payerName: payment.details?.consumerName?.trim() || null,
  };
}

/**
 * The webhook for the payment, at WEBHOOK_BASE_URL when it is set (such as a
 * public tunnel to a development machine) and at the base URL otherwise. Mollie
 * cannot reach a webhook on localhost, and refuses to create the payment for one.
 */
function webhookUrl(baseUrl: string): string | undefined {
  const { hostname } = new URL(baseUrl);
  return hostname === "localhost" || hostname === "127.0.0.1" ? undefined : `${baseUrl}/api/v1/internal/mollie-verification`;
}

const PAYMENT_PROCESSING_MESSAGE = "Your payment is still being processed. Please check the payment again in a moment.";

/**
 * The page of the session's payment when it is kept, as it may still be paid, or
 * null when there is none or it can be replaced: it failed, was canceled or expired.
 * Throws when it was paid, or while the bank processes it. Mollie is asked for the
 * current state, as its webhook may not have arrived yet.
 */
async function pageOfKeptPayment(
  stored: VerificationPayment | null,
  dependencies: Pick<VerificationPaymentDependencies, "getPayment">
): Promise<string | null> {
  if (!stored) {
    return null;
  }
  const current = FINAL_PAYMENT_STATUSES.includes(stored.status) ? null : await dependencies.getPayment(stored.id);
  // A payment Mollie does not know under our key can no longer be paid.
  const status = FINAL_PAYMENT_STATUSES.includes(stored.status) ? stored.status : current?.status ?? "expired";
  if (status === "paid") {
    throw new UserFacingError("The verification payment has already been made.");
  }
  if (FAILED_PAYMENT_STATUSES.includes(status)) {
    return null;
  }
  const checkoutUrl = status === "open" ? current?._links?.checkout?.href : undefined;
  if (checkoutUrl) {
    return checkoutUrl;
  }
  throw new UserFacingError(PAYMENT_PROCESSING_MESSAGE);
}

/**
 * Starts the session's verification payment and resolves to the page where the
 * representative pays. Only a payment that failed, was canceled or expired is
 * replaced by a new one. One that may still be paid is kept, since the session
 * would miss its outcome otherwise: while it is open its own page is given again,
 * and while the bank processes it the representative is asked to wait.
 */
export async function startVerificationPayment(
  log: CompanyVerificationLog,
  company: Company,
  dependencies: VerificationPaymentDependencies = defaultDependencies
): Promise<string> {
  if (log.status !== "opened") {
    throw new UserFacingError("This verification has already been submitted.");
  }
  if (!requiresVerificationPayment(company, await isPlayground(company.teamId))) {
    throw new UserFacingError("This verification does not take a payment.");
  }
  const stored = log.verificationPayment;
  const keptPage = await pageOfKeptPayment(stored, dependencies);
  if (keptPage) {
    return keptPage;
  }

  // Read here rather than with getBaseUrlOrThrow: company-verification.ts imports this module.
  const baseUrl = process.env.BASE_URL;
  if (!baseUrl) {
    throw new Error("BASE_URL environment variable is not set");
  }
  const payment = await dependencies.createPayment({
    amount: "0.01",
    // Bank statements show about 35 characters of it.
    description: "Verificatie Recommand Peppol",
    method: "ideal",
    redirectUrl: `${baseUrl}/company-verification/${log.id}/verify`,
    webhookUrl: webhookUrl(process.env.WEBHOOK_BASE_URL || baseUrl),
    metadata: { companyVerificationLogId: log.id },
  });
  const checkoutUrl = payment._links?.checkout?.href;
  if (!checkoutUrl) {
    throw new Error(`Mollie created payment ${payment.id} without a checkout page`);
  }

  const rows = await db
    .update(companyVerificationLog)
    .set({ verificationPayment: toVerificationPayment(payment) })
    .where(
      and(
        eq(companyVerificationLog.id, log.id),
        eq(companyVerificationLog.status, "opened"),
        // Only the payment read above is replaced: a payment another request started
        // since, or one that was paid since, is kept.
        sql`${companyVerificationLog.verificationPayment}->>'id' IS NOT DISTINCT FROM ${stored?.id ?? null}`,
        sql`${companyVerificationLog.verificationPayment}->>'status' IS DISTINCT FROM 'paid'`
      )
    )
    .returning({ id: companyVerificationLog.id });
  if (rows.length === 0) {
    // Another request got there first; its payment is the one to pay.
    const current = await db
      .select({ status: companyVerificationLog.status, verificationPayment: companyVerificationLog.verificationPayment })
      .from(companyVerificationLog)
      .where(eq(companyVerificationLog.id, log.id))
      .then((rows) => rows[0]);
    if (current?.status !== "opened") {
      throw new UserFacingError("This verification has already been submitted.");
    }
    const winnerPage = await pageOfKeptPayment(current.verificationPayment, dependencies);
    if (winnerPage) {
      return winnerPage;
    }
    throw new UserFacingError(PAYMENT_PROCESSING_MESSAGE);
  }
  return checkoutUrl;
}

/**
 * Takes a payment's current state from Mollie onto the session that holds it, for
 * Mollie's webhook, which only gives the payment's id and is not signed. Mollie is
 * only asked about a payment a session holds: an id no session holds, for example
 * one a session replaced with a newer payment, changes nothing. Resolves to the
 * payment the session now keeps, or null when no session holds the id.
 */
export async function syncVerificationPayment(
  paymentId: string,
  dependencies: Pick<VerificationPaymentDependencies, "getPayment"> = defaultDependencies
): Promise<VerificationPayment | null> {
  if (!MOLLIE_PAYMENT_ID.test(paymentId)) {
    return null;
  }
  const holdsPayment = sql`${companyVerificationLog.verificationPayment}->>'id' = ${paymentId}`;
  const session = await db
    .select({ id: companyVerificationLog.id })
    .from(companyVerificationLog)
    .where(holdsPayment)
    .then((rows) => rows[0]);
  if (!session) {
    return null;
  }
  const payment = await dependencies.getPayment(paymentId);
  if (!payment || payment.id !== paymentId) {
    return null;
  }
  const verificationPayment = toVerificationPayment(payment);
  const rows = await db
    .update(companyVerificationLog)
    .set({ verificationPayment })
    .where(
      and(
        eq(companyVerificationLog.id, session.id),
        holdsPayment,
        // A paid payment never goes back, whatever an earlier read of Mollie says.
        sql`${companyVerificationLog.verificationPayment}->>'status' IS DISTINCT FROM 'paid'`
      )
    )
    .returning({ id: companyVerificationLog.id });
  if (rows.length > 0) {
    return verificationPayment;
  }
  // Already paid, or replaced since: the session's payment as it now stands.
  return await db
    .select({ verificationPayment: companyVerificationLog.verificationPayment })
    .from(companyVerificationLog)
    .where(eq(companyVerificationLog.id, session.id))
    .then((rows) => rows[0]?.verificationPayment ?? null);
}

/**
 * The session's verification payment, asking Mollie for its state while it is not
 * final: the representative may be back from paying before Mollie's webhook arrives.
 */
export async function refreshVerificationPayment(
  log: Pick<CompanyVerificationLog, "verificationPayment">,
  dependencies: Pick<VerificationPaymentDependencies, "getPayment"> = defaultDependencies
): Promise<VerificationPayment | null> {
  const payment = log.verificationPayment;
  if (!payment || FINAL_PAYMENT_STATUSES.includes(payment.status)) {
    return payment ?? null;
  }
  try {
    return (await syncVerificationPayment(payment.id, dependencies)) ?? payment;
  } catch (error) {
    console.error(`Could not refresh verification payment ${payment.id}:`, error);
    return payment;
  }
}
