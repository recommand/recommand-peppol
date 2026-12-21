import { applySimulatedDeliveryOutcome, type DeliveryFailure } from "@peppol/data/deliveries";
import { playgroundSimulations } from "@peppol/db/schema";
import { db } from "@recommand/db";
import { captureEvents } from "./event-capture";
import { sql } from "drizzle-orm";

/**
 * What a send can be made to fail with: the receiving access point cannot be reached,
 * it refuses the message, or it never says what became of it.
 */
export const SIMULATED_DELIVERY_FAILURES = ["transport", "recipient_rejected", "unknown_outcome"] as const;
export type SimulatedDeliveryFailure = (typeof SIMULATED_DELIVERY_FAILURES)[number];

/** How a simulated outgoing document's delivery ends: delivered, or one of the failures. */
export const SIMULATED_DELIVERY_OUTCOMES = ["delivered", ...SIMULATED_DELIVERY_FAILURES] as const;
export type SimulatedDeliveryOutcome = (typeof SIMULATED_DELIVERY_OUTCOMES)[number];

/** The outcome of a delivery failure that waits for its send. */
export const ARMED_OUTCOME = "armed";

const FAILURES: Record<Exclude<SimulatedDeliveryFailure, "unknown_outcome">, DeliveryFailure> = {
  transport: {
    category: "transport",
    message: "The receiving access point could not be reached: 3 attempts, no response.",
    providerCode: null,
  },
  recipient_rejected: {
    category: "recipient_rejected",
    message: "The receiving access point refused the message.",
    providerCode: null,
  },
};

export type ArmedDeliveryFailure = {
  simulationId: string;
  failure: SimulatedDeliveryFailure;
};

/**
 * Takes the delivery failure armed for this send, if there is one: one armed for the
 * send's document number, or else the oldest one armed for the company's next send.
 * Taking it is a single update, so of two sends at once only one fails.
 */
export async function claimArmedDeliveryFailure(options: {
  teamId: string;
  companyId: string;
  documentNumber: string | null;
}): Promise<ArmedDeliveryFailure | null> {
  const result = await db.execute<{ id: string; failure: SimulatedDeliveryFailure }>(sql`
    update ${playgroundSimulations}
    set outcome = ${playgroundSimulations.details}->>'failure'
    where ${playgroundSimulations.id} = (
      select id from ${playgroundSimulations}
      where team_id = ${options.teamId}
        and company_id = ${options.companyId}
        and type = 'outgoing_document'
        and outcome = ${ARMED_OUTCOME}
        and (details->>'documentNumber' is null or details->>'documentNumber' = ${options.documentNumber})
      order by (details->>'documentNumber' is null), created_at
      limit 1
      for update skip locked
    )
    returning ${playgroundSimulations.id} as id, ${playgroundSimulations.details}->>'failure' as failure
  `);
  const row = result.rows[0];
  return row ? { simulationId: row.id, failure: row.failure } : null;
}

/**
 * Puts a claimed failure back for the next send, when the send that claimed it was
 * not recorded.
 */
export async function releaseArmedDeliveryFailure(armed: ArmedDeliveryFailure) {
  await db.execute(sql`
    update ${playgroundSimulations}
    set outcome = ${ARMED_OUTCOME}
    where id = ${armed.simulationId} and document_id is null
  `);
}

/**
 * Settles a send that took an armed failure, once its document is recorded with a
 * pending Peppol delivery: the access point reports the failure, which fires
 * document.delivery_status_changed, or for an unknown outcome reports nothing at all.
 * The simulation names the document first, so it does even if the report fails.
 */
export async function settleArmedDeliveryFailure(armed: ArmedDeliveryFailure, documentId: string) {
  await db.execute(sql`
    update ${playgroundSimulations}
    set document_id = ${documentId}
    where id = ${armed.simulationId}
  `);
  const { result: reported, events } = await captureEvents(() => reportSimulatedDeliveryOutcome(documentId, armed.failure));
  if (reported) {
    await db.execute(sql`
      update ${playgroundSimulations}
      set webhook_events = array['document.delivery_status_changed'],
          events = events || ${JSON.stringify(events)}::jsonb
      where id = ${armed.simulationId}
    `);
  }
}

/**
 * Reports what became of a playground document's pending Peppol delivery, as the
 * access point would: delivered or failed, which fires
 * document.delivery_status_changed. An unknown outcome is never reported, so the
 * delivery stays pending. Returns whether a report was applied.
 */
export async function reportSimulatedDeliveryOutcome(
  documentId: string,
  outcome: SimulatedDeliveryOutcome,
): Promise<boolean> {
  if (outcome === "unknown_outcome") return false;
  return await applySimulatedDeliveryOutcome(
    documentId,
    outcome === "delivered" ? { status: "delivered" } : { status: "failed", failure: FAILURES[outcome] },
  );
}

/** The failure a simulated delivery outcome records, for a delivery written as failed. */
export function simulatedDeliveryFailure(outcome: Exclude<SimulatedDeliveryOutcome, "delivered" | "unknown_outcome">) {
  return FAILURES[outcome];
}
