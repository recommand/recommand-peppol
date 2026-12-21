import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import {
  COMPANY_ID,
  TEAM_ID,
  connectTestDatabase,
  deliveryRows,
  deliveryStatusEventRows,
  seedDelivery,
  seedDeliveryStatusRule,
  seedDocument,
  seedTeamAndCompany,
  testDatabaseUrl,
  truncateDocumentData,
} from "./harness";

// A delivery failure a playground arms waits for the send it is meant for, and only
// that send takes it. Taking it is one conditional update, so what two sends at once
// see, and which armed failure a send takes, is asserted against a real PostgreSQL.

const alerts: string[] = [];
let pool: Pool;
let failures: typeof import("../../data/playground/delivery-failures");

async function arm(id: string, failure: string, documentNumber: string | null, createdAt: string) {
  await pool.query(
    `INSERT INTO peppol_playground_simulations (id, team_id, company_id, type, outcome, details, run_rules, created_at)
     VALUES ($1, $2, $3, 'outgoing_document', 'armed', $4, true, $5)`,
    [id, TEAM_ID, COMPANY_ID, JSON.stringify({ failure, documentNumber }), createdAt],
  );
}

async function simulationRows() {
  const { rows } = await pool.query(
    `SELECT id, outcome, document_id AS "documentId", webhook_events AS "webhookEvents"
     FROM peppol_playground_simulations ORDER BY id`,
  );
  return rows;
}

describe.skipIf(!testDatabaseUrl)("playground delivery failures against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    const database = drizzle(pool);
    mock.module("@recommand/db", () => ({ db: database }));
    mock.module("@peppol/utils/system-notifications/telegram", () => ({
      sendSystemAlert: (title: string) => {
        alerts.push(title);
      },
    }));
    (await import("../../lib/event-types")).registerPeppolEventTypes();
    failures = await import("../../data/playground/delivery-failures");
    await seedTeamAndCompany(pool);
    await seedDeliveryStatusRule(pool);
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    alerts.length = 0;
    await truncateDocumentData(pool);
    await pool.query("TRUNCATE peppol_playground_simulations");
  });

  const claim = (documentNumber: string | null) =>
    failures.claimArmedDeliveryFailure({ teamId: TEAM_ID, companyId: COMPANY_ID, documentNumber });

  it("gives a named send its own failure, and the next other send the failure armed for it", async () => {
    await arm("sim_a_next", "transport", null, "2026-12-18T09:00:00Z");
    await arm("sim_b_named", "recipient_rejected", "INV-7", "2026-12-18T09:01:00Z");

    expect(await claim("INV-7")).toEqual({ simulationId: "sim_b_named", failure: "recipient_rejected" });
    expect(await claim("INV-8")).toEqual({ simulationId: "sim_a_next", failure: "transport" });
    // Both are taken: the send after them is delivered as usual.
    expect(await claim("INV-9")).toBeNull();
    expect((await simulationRows()).map((row) => row.outcome)).toEqual(["transport", "recipient_rejected"]);
  });

  it("leaves a failure named for another document to that document", async () => {
    await arm("sim_named", "transport", "INV-7", "2026-12-18T09:00:00Z");
    expect(await claim("INV-8")).toBeNull();
    expect(await claim(null)).toBeNull();
    expect(await claim("INV-7")).toEqual({ simulationId: "sim_named", failure: "transport" });
  });

  it("gives one armed failure to only one of two sends at once", async () => {
    await arm("sim_once", "transport", null, "2026-12-18T09:00:00Z");
    const claimed = await Promise.all([claim("INV-1"), claim("INV-2")]);
    expect(claimed.filter(Boolean)).toHaveLength(1);
  });

  it("puts a failure back for the next send when the send that took it was not recorded", async () => {
    await arm("sim_back", "transport", null, "2026-12-18T09:00:00Z");
    const claimed = (await claim("INV-1"))!;
    await failures.releaseArmedDeliveryFailure(claimed);

    expect(await simulationRows()).toMatchObject([{ outcome: "armed", documentId: null }]);
    expect(await claim("INV-2")).toEqual({ simulationId: "sim_back", failure: "transport" });
  });

  it("fails the send's pending delivery as the access point would report it, without alerting anyone", async () => {
    await arm("sim_transport", "transport", null, "2026-12-18T09:00:00Z");
    await seedDocument(pool, { id: "doc_failing" });
    await seedDelivery(pool, { id: "dlv_failing", documentId: "doc_failing", status: "pending" });

    const armed = await claim("INV-1");
    await failures.settleArmedDeliveryFailure(armed!, "doc_failing");

    expect(await deliveryRows(pool, "doc_failing")).toMatchObject([
      {
        status: "failed",
        failureCategory: "transport",
        failureMessage: "The receiving access point could not be reached: 3 attempts, no response.",
      },
    ]);
    const events = await deliveryStatusEventRows(pool);
    expect(events).toHaveLength(1);
    expect(events[0]!.payload.payload).toMatchObject({ status: "failed", previousStatus: "pending" });
    expect(alerts).toEqual([]);
    expect(await simulationRows()).toEqual([
      {
        id: "sim_transport",
        outcome: "transport",
        documentId: "doc_failing",
        webhookEvents: ["document.delivery_status_changed"],
      },
    ]);
  });

  it("leaves the delivery pending, and the customer untold, for an outcome that is never confirmed", async () => {
    await arm("sim_unknown", "unknown_outcome", null, "2026-12-18T09:00:00Z");
    await seedDocument(pool, { id: "doc_pending" });
    await seedDelivery(pool, { id: "dlv_pending", documentId: "doc_pending", status: "pending" });

    await failures.settleArmedDeliveryFailure((await claim(null))!, "doc_pending");

    expect(await deliveryRows(pool, "doc_pending")).toMatchObject([{ status: "pending" }]);
    expect(await deliveryStatusEventRows(pool)).toEqual([]);
    expect(await simulationRows()).toMatchObject([{ outcome: "unknown_outcome", webhookEvents: [] }]);
  });

  it("reports a delivered outcome as the access point would, which announces the status change", async () => {
    await seedDocument(pool, { id: "doc_delivered" });
    await seedDelivery(pool, { id: "dlv_delivered", documentId: "doc_delivered", status: "pending" });

    expect(await failures.reportSimulatedDeliveryOutcome("doc_delivered", "delivered")).toBe(true);

    expect(await deliveryRows(pool, "doc_delivered")).toMatchObject([{ status: "delivered", failureCategory: null }]);
    const events = await deliveryStatusEventRows(pool);
    expect(events).toHaveLength(1);
    expect(events[0]!.payload.payload).toMatchObject({ status: "delivered", previousStatus: "pending" });
  });

  it("reports nothing for an outcome that is never confirmed", async () => {
    await seedDocument(pool, { id: "doc_unconfirmed" });
    await seedDelivery(pool, { id: "dlv_unconfirmed", documentId: "doc_unconfirmed", status: "pending" });

    expect(await failures.reportSimulatedDeliveryOutcome("doc_unconfirmed", "unknown_outcome")).toBe(false);
    expect(await deliveryRows(pool, "doc_unconfirmed")).toMatchObject([{ status: "pending" }]);
    expect(await deliveryStatusEventRows(pool)).toEqual([]);
  });
});
