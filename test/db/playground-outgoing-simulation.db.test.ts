import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import {
  COMPANY_ID,
  TEAM_ID,
  connectTestDatabase,
  deliveryRows,
  seedDeliveryStatusRule,
  seedTeamAndCompany,
  testDatabaseUrl,
  truncateDocumentData,
} from "./harness";

// A simulated outgoing document is stored as a sent one is. With the team's rules it
// is announced as one too: document.sent, then the delivery status change its report
// fires. Without them nothing is announced, whichever way the delivery ends. Whether
// a rule's delivery was queued is asserted against a real PostgreSQL.

let pool: Pool;
let simulations: typeof import("../../data/playground/simulations");

const RECIPIENT = "0208:0750000040";

async function seedSentRule() {
  await pool.query(
    `INSERT INTO rules (id, team_id, name, enabled, event_type, condition, actions, schema_version)
     VALUES ('rule_sent', $1, 'Sent', true, 'peppol.document.sent.v1', null, $2, 1)
     ON CONFLICT (id) DO NOTHING`,
    [TEAM_ID, JSON.stringify([{ type: "webhook", version: 1, config: { url: "https://example.com/sent" } }])],
  );
}

async function queuedEventTypes() {
  const { rows } = await pool.query(`SELECT event_type FROM rule_action_deliveries ORDER BY created_at, id`);
  return rows.map((row) => row.event_type as string);
}

async function recordedEventTypes(simulationId: string) {
  const { rows } = await pool.query(`SELECT events FROM peppol_playground_simulations WHERE id = $1`, [simulationId]);
  return (rows[0].events as { type: string }[]).map((event) => event.type);
}

describe.skipIf(!testDatabaseUrl)("playground outgoing simulations against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    mock.module("@peppol/utils/system-notifications/telegram", () => ({ sendSystemAlert: () => {} }));
    (await import("../../lib/event-types")).registerPeppolEventTypes();
    simulations = await import("../../data/playground/simulations");
    await seedTeamAndCompany(pool);
    await pool.query("UPDATE peppol_team_extensions SET is_playground = true WHERE id = $1", [TEAM_ID]);
    // The harness company sends through the French access point, which sends from a SIREN.
    await pool.query(
      `INSERT INTO peppol_company_identifiers (id, company_id, scheme, identifier)
       VALUES ('ci_outgoing_simulation', $1, '0225', '732829320') ON CONFLICT (id) DO NOTHING`,
      [COMPANY_ID],
    );
    await seedSentRule();
    await seedDeliveryStatusRule(pool);
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    await truncateDocumentData(pool);
    await pool.query("TRUNCATE peppol_playground_simulations");
  });

  const simulate = (outcome: "delivered" | "transport" | "recipient_rejected" | "unknown_outcome", runRules: boolean) =>
    simulations.simulateOutgoingDocument({
      teamId: TEAM_ID,
      companyId: COMPANY_ID,
      recipientId: RECIPIENT,
      sample: "invoice",
      outcome,
      runRules,
    });

  it("announces the document and its delivery to the team's rules", async () => {
    const simulation = await simulate("delivered", true);

    expect(simulation!.webhookEvents).toEqual(["document.sent", "document.delivery_status_changed"]);
    expect(await recordedEventTypes(simulation!.id)).toEqual([
      "peppol.document.sent.v1",
      "peppol.document.delivery_status.v1",
    ]);
    expect(await queuedEventTypes()).toEqual(["peppol.document.sent.v1", "peppol.document.delivery_status.v1"]);
  });

  it.each([
    ["delivered", "delivered"],
    ["transport", "failed"],
    ["recipient_rejected", "failed"],
    ["unknown_outcome", "pending"],
  ] as const)("announces nothing without the team's rules when the delivery is %s", async (outcome, status) => {
    const simulation = await simulate(outcome, false);

    expect(simulation!.webhookEvents).toEqual([]);
    expect(await recordedEventTypes(simulation!.id)).toEqual([]);
    expect(await queuedEventTypes()).toEqual([]);
    // The document is stored with its outcome all the same.
    const deliveries = await deliveryRows(pool, simulation!.documentId!);
    expect(deliveries.map((delivery) => delivery.status)).toEqual([status]);
  });
});
