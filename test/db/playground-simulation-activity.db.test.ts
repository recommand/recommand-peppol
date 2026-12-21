import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import {
  COMPANY_ID,
  TEAM_ID,
  connectTestDatabase,
  seedDocument,
  seedTeamAndCompany,
  testDatabaseUrl,
  truncateDocumentData,
} from "./harness";

// The Playground page shows what a simulation set off: the events it published, the
// body a webhook of each receives, and what the team's rules did with them. The
// events are captured while the simulation runs and kept with it; the rules' work is
// found in the stored deliveries of those events. Both are asserted against a real
// PostgreSQL, as is the lookup for simulations run before events were kept, which
// filters on the event inside each delivery's JSON.

let pool: Pool;
let activity: typeof import("../../data/playground/simulation-activity");
let capture: typeof import("../../data/playground/event-capture");
let events: typeof import("@core/data/rules/events");

const DOCUMENT_ID = "doc_simulated";
const RECEIVED = "peppol.document.received.v1";
const LABELLED = "peppol.document.label.assigned.v1";

function envelope(id: string, type: string, aggregateId = DOCUMENT_ID) {
  return {
    id,
    type,
    teamId: TEAM_ID,
    aggregateType: "peppol.document",
    aggregateId,
    correlationId: null,
    idempotencyKey: `key:${id}`,
    payload: {
      companyId: COMPANY_ID,
      docType: "invoice",
      senderId: "0208:1",
      receiverId: "0208:2",
      labelId: "lbl_1",
      labelName: "Urgent",
    },
    createdAt: "2026-12-18T09:00:00.000Z",
  };
}

async function recordSimulation(
  id: string,
  options: { documentId?: string | null; webhookEvents?: string[]; events?: unknown[]; runRules?: boolean },
) {
  await pool.query(
    `INSERT INTO peppol_playground_simulations (id, team_id, company_id, type, outcome, document_id, run_rules, webhook_events, events)
     VALUES ($1, $2, $3, 'incoming_document', 'received', $4, $5, $6, $7)`,
    [
      id,
      TEAM_ID,
      COMPANY_ID,
      options.documentId === undefined ? DOCUMENT_ID : options.documentId,
      options.runRules ?? true,
      options.webhookEvents ?? [],
      JSON.stringify(options.events ?? []),
    ],
  );
}

async function seedRule(id: string, name: string, actions: unknown[]) {
  await pool.query(`INSERT INTO rules (id, team_id, name, event_type, actions) VALUES ($1, $2, $3, '*', $4)`, [
    id,
    TEAM_ID,
    name,
    JSON.stringify(actions),
  ]);
}

async function seedDelivery(options: {
  id: string;
  ruleId: string;
  actionIndex: number;
  actionType: string;
  event: ReturnType<typeof envelope>;
  status?: string;
  lastResponseStatus?: number | null;
}) {
  await pool.query(
    `INSERT INTO rule_action_deliveries (id, rule_id, action_index, action_type, action_version, event_id, event_type, team_id, idempotency_key, payload, status, last_response_status)
     VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $8, $9, $10, $11)`,
    [
      options.id,
      options.ruleId,
      options.actionIndex,
      options.actionType,
      options.event.id,
      options.event.type,
      TEAM_ID,
      options.event.idempotencyKey,
      JSON.stringify(options.event),
      options.status ?? "succeeded",
      options.lastResponseStatus ?? null,
    ],
  );
}

const summarize = (result: Awaited<ReturnType<typeof activity.getSimulationActivity>>) =>
  result.events.map((event) => ({
    event: event.webhookEventType ?? event.type,
    deliveries: event.deliveries.map((delivery) => [
      delivery.ruleName,
      delivery.actionType,
      delivery.target,
      delivery.status,
      delivery.lastResponseStatus,
    ]),
  }));

describe.skipIf(!testDatabaseUrl)("playground simulation activity against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    (await import("../../lib/event-types")).registerPeppolEventTypes();
    activity = await import("../../data/playground/simulation-activity");
    capture = await import("../../data/playground/event-capture");
    events = await import("@core/data/rules/events");
    await seedTeamAndCompany(pool);
    await pool.query("UPDATE peppol_team_extensions SET is_playground = true WHERE id = $1", [TEAM_ID]);
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    await truncateDocumentData(pool);
    await pool.query("TRUNCATE peppol_playground_simulations, rules CASCADE");
    await seedDocument(pool, { id: DOCUMENT_ID, direction: "incoming" });
  });

  it("captures the events a run publishes, and only that run's", async () => {
    const publish = (aggregateId: string) =>
      events.publishEvent(RECEIVED, {
        teamId: TEAM_ID,
        aggregateType: "peppol.document",
        aggregateId,
        idempotencyKey: `received:${aggregateId}`,
        payload: {
          companyId: COMPANY_ID,
          docType: "invoice",
          senderId: "0208:1",
          receiverId: "0208:2",
          peppolMessageId: null,
          peppolConversationId: null,
          envelopeId: null,
          countryC1: "BE",
        },
      });

    const [first, second] = await Promise.all([
      capture.captureEvents(async () => {
        await publish("doc_first");
        await new Promise((resolve) => setTimeout(resolve, 5));
        await publish("doc_first_again");
        return "first";
      }),
      capture.captureEvents(async () => {
        await publish("doc_second");
        return "second";
      }),
    ]);
    // An event outside any run is captured by none.
    await publish("doc_outside");

    expect(first.result).toBe("first");
    expect(first.events.map((event) => event.aggregateId)).toEqual(["doc_first", "doc_first_again"]);
    expect(second.events.map((event) => event.aggregateId)).toEqual(["doc_second"]);
  });

  it("gives every recorded event with its body, and what each rule did with it", async () => {
    const received = envelope("ev_received", RECEIVED);
    const labelled = envelope("ev_labelled", LABELLED);
    await recordSimulation("sim_received", { webhookEvents: ["document.received"], events: [received, labelled] });
    await seedRule("rul_main", "Main endpoint", [
      { type: "webhook", version: 1, config: { url: "https://hooks.example.com/recommand?token=secret" } },
      { type: "email", version: 1, config: { to: ["ops@example.com"] } },
    ]);
    await seedRule("rul_backup", "Backup endpoint", [{ type: "webhook", version: 1, config: { url: "https://backup.example.com/" } }]);
    await seedDelivery({ id: "rad_1", ruleId: "rul_main", actionIndex: 0, actionType: "webhook", event: received, lastResponseStatus: 200 });
    await seedDelivery({ id: "rad_2", ruleId: "rul_main", actionIndex: 1, actionType: "email", event: received, status: "pending" });
    await seedDelivery({ id: "rad_3", ruleId: "rul_backup", actionIndex: 0, actionType: "webhook", event: received, status: "failed", lastResponseStatus: 500 });
    // The same document's event from outside the simulation is not its.
    await seedDelivery({ id: "rad_4", ruleId: "rul_main", actionIndex: 0, actionType: "webhook", event: envelope("ev_other", RECEIVED) });

    const result = await activity.getSimulationActivity(TEAM_ID, "sim_received");

    expect(result.runRules).toBe(true);
    expect(summarize(result)).toEqual([
      {
        event: "document.received",
        deliveries: [
          // The query, which can hold a token, is left out of the target.
          ["Main endpoint", "webhook", "hooks.example.com/recommand", "succeeded", 200],
          ["Main endpoint", "email", "ops@example.com", "pending", null],
          ["Backup endpoint", "webhook", "backup.example.com", "failed", 500],
        ],
      },
      // An event no rule acted on is still there, with its body.
      { event: "document.label.assigned", deliveries: [] },
    ]);
    expect(result.events[0]!.body).toEqual({
      eventType: "document.received",
      documentId: DOCUMENT_ID,
      teamId: TEAM_ID,
      companyId: COMPANY_ID,
    });
    expect(result.events[1]!.body.eventType).toBe("document.label.assigned");
  });

  it("finds an earlier simulation's events through its document's deliveries", async () => {
    // Run before events were kept: only the webhook events it published are known.
    await recordSimulation("sim_earlier", { webhookEvents: ["document.received"] });
    await seedRule("rul_email", "Email only", [{ type: "email", version: 1, config: { to: ["ops@example.com"] } }]);
    await seedDelivery({ id: "rad_1", ruleId: "rul_email", actionIndex: 0, actionType: "email", event: envelope("ev_received", RECEIVED), status: "pending" });
    // A later label on the same document is not the simulation's doing.
    await seedDelivery({ id: "rad_2", ruleId: "rul_email", actionIndex: 0, actionType: "email", event: envelope("ev_label", LABELLED) });

    const result = await activity.getSimulationActivity(TEAM_ID, "sim_earlier");

    expect(summarize(result)).toEqual([
      { event: "document.received", deliveries: [["Email only", "email", "ops@example.com", "pending", null]] },
    ]);
    expect(result.events[0]!.body.documentId).toBe(DOCUMENT_ID);
  });

  it("says when rules were skipped, finds nothing without a document, and refuses another team's simulation", async () => {
    await recordSimulation("sim_skipped", { runRules: false });
    await recordSimulation("sim_armed", { documentId: null });

    expect(await activity.getSimulationActivity(TEAM_ID, "sim_skipped")).toEqual({ runRules: false, events: [] });
    expect(await activity.getSimulationActivity(TEAM_ID, "sim_armed")).toEqual({ runRules: true, events: [] });
    await expect(activity.getSimulationActivity(TEAM_ID, "sim_unknown")).rejects.toThrow("Simulation not found");
  });
});
