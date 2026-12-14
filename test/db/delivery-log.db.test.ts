import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import {
  TEAM_ID,
  connectTestDatabase,
  seedDelivery,
  seedDocument,
  seedTeamAndCompany,
  testDatabaseUrl,
  truncateDocumentData,
} from "./harness";

// The Delivery log reads two tables, documents' deliveries and rule deliveries, a
// page at a time by the same keyset. What only a database shows: that the merged
// pages are in order, that following the cursors visits every row exactly once,
// and that each filter reaches the right rows.

let pool: Pool;
let listDeliveryLog: typeof import("@peppol/data/delivery-log").listDeliveryLog;
let getLastRuleDeliveries: typeof import("@core/data/rules/rules").getLastRuleDeliveries;
let countTeamRuleDeliveries: typeof import("@core/data/rules/team-deliveries").countTeamRuleDeliveries;
let countDeliveryLog: typeof import("@peppol/data/delivery-log").countDeliveryLog;
let getFailedRuleDeliveries: typeof import("@peppol/data/overview-attention").getFailedRuleDeliveries;

const base = new Date("2026-11-01T12:00:00Z");
const minutes = (count: number) => new Date(base.getTime() + count * 60_000);

async function seedRule(id: string, actions: unknown[]) {
  await pool.query(
    `INSERT INTO rules (id, team_id, name, enabled, event_type, condition, actions, schema_version)
     VALUES ($1, $2, $3, true, 'peppol.document.delivery_status.v1', null, $4, 1)`,
    [id, TEAM_ID, `Rule ${id}`, JSON.stringify(actions)]
  );
}

async function seedRuleDelivery(options: {
  id: string;
  ruleId: string;
  actionIndex?: number;
  actionType?: "webhook" | "email";
  status: "pending" | "in_flight" | "succeeded" | "failed" | "giving_up";
  documentId?: string;
  createdAt: Date;
  responseStatus?: number | null;
  isTest?: boolean;
}) {
  await pool.query(
    `INSERT INTO rule_action_deliveries
       (id, rule_id, action_index, action_type, action_version, event_id, event_type, team_id,
        aggregate_type, aggregate_id, target, idempotency_key, payload, status, attempts, last_response_status, created_at, is_test)
     VALUES ($1, $2, $3, $4, 1, $5, 'peppol.document.delivery_status.v1', $6,
             $7, $8, $9, $10, '{}', $11, 1, $12, $13, $14)`,
    [
      options.id,
      options.ruleId,
      options.actionIndex ?? 0,
      options.actionType ?? "webhook",
      `ev_${options.id}`,
      TEAM_ID,
      options.documentId ? "peppol.document" : "peppol.company",
      options.documentId ?? "cmp_db_test",
      options.actionType === "email" ? "ops@example.com" : "https://erp.example.com/hook",
      `idem_${options.id}`,
      options.status,
      options.responseStatus ?? null,
      options.createdAt,
      options.isTest ?? false,
    ]
  );
}

async function seedDocumentDelivery(id: string, documentId: string, status: "pending" | "delivered" | "failed", createdAt: Date) {
  await seedDelivery(pool, { id, documentId, status });
  await pool.query(`UPDATE peppol_document_deliveries SET created_at = $1 WHERE id = $2`, [createdAt, id]);
}

describe.skipIf(!testDatabaseUrl)("delivery log against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    ({ listDeliveryLog, countDeliveryLog } = await import("@peppol/data/delivery-log"));
    getLastRuleDeliveries = (await import("@core/data/rules/rules")).getLastRuleDeliveries;
    countTeamRuleDeliveries = (await import("@core/data/rules/team-deliveries")).countTeamRuleDeliveries;
    getFailedRuleDeliveries = (await import("@peppol/data/overview-attention")).getFailedRuleDeliveries;
    await seedTeamAndCompany(pool);

    await truncateDocumentData(pool);
    await pool.query(`DELETE FROM rules`);
    await seedDocument(pool, { id: "doc_a" });
    await pool.query(
      `UPDATE peppol_transmitted_documents
       SET parsed = '{"invoiceNumber":"INV-7","buyer":{"name":"Buyer BV"},"seller":{"name":"Seller SA"},"lines":[{"name":"x"}]}'
       WHERE id = 'doc_a'`
    );
    await seedDocument(pool, { id: "doc_b" });

    await seedRule("rule_hook", [
      { type: "webhook", version: 1, config: { url: "https://erp.example.com/hook" } },
      { type: "email", version: 1, config: { to: ["ops@example.com"] } },
    ]);
    await seedRule("rule_other", [{ type: "webhook", version: 1, config: { url: "https://crm.example.com" } }]);

    // Newest last. Two rows share a creation time, to show the id breaks the tie.
    await seedDocumentDelivery("dlv_1", "doc_a", "delivered", minutes(1));
    await seedRuleDelivery({ id: "rad_1", ruleId: "rule_hook", status: "succeeded", documentId: "doc_a", createdAt: minutes(2), responseStatus: 200 });
    await seedRuleDelivery({ id: "rad_2", ruleId: "rule_hook", actionIndex: 1, actionType: "email", status: "giving_up", documentId: "doc_a", createdAt: minutes(3) });
    await seedDocumentDelivery("dlv_2", "doc_b", "failed", minutes(4));
    await seedRuleDelivery({ id: "rad_3", ruleId: "rule_other", status: "failed", documentId: "doc_b", createdAt: minutes(4), responseStatus: 503 });
    await seedRuleDelivery({ id: "rad_4", ruleId: "rule_hook", status: "pending", createdAt: minutes(5) });
    await seedDocumentDelivery("dlv_3", "doc_b", "pending", minutes(6));
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  it("returns each rule's newest delivery, of any of its actions", async () => {
    const last = await getLastRuleDeliveries(TEAM_ID, ["rule_hook", "rule_other", "rule_none"]);
    expect(last.get("rule_hook")?.id).toBe("rad_4");
    expect(last.get("rule_other")?.id).toBe("rad_3");
    expect(last.has("rule_none")).toBe(false);
    expect(await getLastRuleDeliveries("team_other", ["rule_hook"])).toEqual(new Map());
  });

  it("lists only rule deliveries, newest first, and the cursors visit every row once", async () => {
    const seen: string[] = [];
    let before = null;
    for (let page = 0; page < 10; page++) {
      const result: Awaited<ReturnType<typeof listDeliveryLog>> = await listDeliveryLog(TEAM_ID, {}, { before, limit: 2, withDocuments: true });
      seen.push(...result.entries.map((entry) => entry.id));
      if (!result.nextCursor) break;
      before = result.nextCursor;
    }
    // The document deliveries (dlv_*) are not rule deliveries and stay out.
    expect(seen).toEqual(["rad_4", "rad_3", "rad_2", "rad_1"]);
  });

  it("describes each row with the document it is about", async () => {
    const { entries } = await listDeliveryLog(TEAM_ID, { documentId: "doc_a" }, { limit: 10, withDocuments: true });
    expect(entries.map((entry) => entry.id)).toEqual(["rad_2", "rad_1"]);
    const [email, webhook] = entries;
    expect(email).toMatchObject({ type: "email", outcome: "failed", target: "ops@example.com", ruleName: "Rule rule_hook" });
    expect(webhook).toMatchObject({ type: "webhook", outcome: "succeeded", httpStatus: 200, attempts: 1, maxAttempts: 6 });
    expect(webhook.document).toEqual({
      id: "doc_a",
      direction: "outgoing",
      type: "invoice",
      number: "INV-7",
      counterparty: "Buyer BV",
    });

    // A caller that may not read documents gets the deliveries without them.
    const { entries: withoutDocuments } = await listDeliveryLog(TEAM_ID, { documentId: "doc_a" }, { limit: 10, withDocuments: false });
    expect(withoutDocuments.map((entry) => entry.document)).toEqual([null, null]);
  });

  it("lists a delivery whose event named no aggregate, without a document", async () => {
    // Deliveries made before the aggregate was recorded keep null where their event did not say.
    await pool.query(
      `INSERT INTO rule_action_deliveries
         (id, rule_id, action_index, action_type, action_version, event_id, event_type, team_id,
          idempotency_key, payload, status, attempts, created_at)
       VALUES ('rad_old', 'rule_other', 0, 'webhook', 1, 'ev_old', 'peppol.document.delivery_status.v1', $1,
               'idem_old', '{}', 'succeeded', 1, $2)`,
      [TEAM_ID, minutes(0)]
    );
    try {
      const { entries } = await listDeliveryLog(TEAM_ID, { ruleId: "rule_other" }, { limit: 10, withDocuments: true });
      const old = entries.find((entry) => entry.id === "rad_old");
      expect(old).toMatchObject({ aggregateType: null, aggregateId: null, documentId: null, document: null, target: null });
    } finally {
      await pool.query(`DELETE FROM rule_action_deliveries WHERE id = 'rad_old'`);
    }
  });

  it("filters on type, rule and outcome", async () => {
    const ids = async (filter: Parameters<typeof listDeliveryLog>[1]) =>
      (await listDeliveryLog(TEAM_ID, filter, { limit: 50, withDocuments: false })).entries.map((entry) => entry.id);

    expect(await ids({ type: "webhook" })).toEqual(["rad_4", "rad_3", "rad_1"]);
    expect(await ids({ type: "email" })).toEqual(["rad_2"]);
    expect(await ids({ since: minutes(4) })).toEqual(["rad_4", "rad_3"]);
    expect(await ids({ ruleId: "rule_other" })).toEqual(["rad_3"]);
    // Failed covers a delivery that will be retried and one that gave up.
    expect(await ids({ outcome: "failed" })).toEqual(["rad_3", "rad_2"]);
    expect(await ids({ outcome: "pending", type: "webhook" })).toEqual(["rad_4"]);

    // The total over every page counts what the same filters list.
    expect(await countDeliveryLog(TEAM_ID, {})).toBe(4);
    expect(await countDeliveryLog(TEAM_ID, { type: "webhook" })).toBe(3);
    expect(await countDeliveryLog(TEAM_ID, { documentId: "doc_a" })).toBe(2);
    expect(await countDeliveryLog(TEAM_ID, { outcome: "failed" })).toBe(2);
  });

  it("counts the team's failed rule deliveries", async () => {
    expect(await countTeamRuleDeliveries(TEAM_ID, { outcome: "failed" })).toBe(2);
    expect(await countTeamRuleDeliveries(TEAM_ID, { outcome: "failed", since: minutes(4) })).toBe(1);
    expect(await countTeamRuleDeliveries("team_other", { outcome: "failed" })).toBe(0);
  });

  it("counts the failed rule deliveries the Overview shows, as the delivery log lists them", async () => {
    const recently = new Date(Date.now() - 60 * 60 * 1000);
    const longAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    await seedRuleDelivery({ id: "rad_recent_1", ruleId: "rule_hook", status: "giving_up", createdAt: recently });
    await seedRuleDelivery({ id: "rad_recent_2", ruleId: "rule_other", status: "failed", createdAt: recently });
    // Neither a test nor a failure older than the window counts.
    await seedRuleDelivery({ id: "rad_recent_test", ruleId: "rule_hook", status: "giving_up", createdAt: recently, isTest: true });
    await seedRuleDelivery({ id: "rad_old", ruleId: "rule_hook", status: "giving_up", createdAt: longAgo });

    const failed = await getFailedRuleDeliveries(TEAM_ID);
    expect(failed.total).toBe(2);
    expect(failed.first.map((delivery) => delivery.ruleName).sort()).toEqual(["Rule rule_hook", "Rule rule_other"]);

    // The Overview's link: failed rule deliveries since the same time, tests left out.
    const { entries } = await listDeliveryLog(
      TEAM_ID,
      { outcome: "failed", since: failed.since, test: false },
      { limit: 50, withDocuments: false }
    );
    expect(entries.map((entry) => entry.id).sort()).toEqual(["rad_recent_1", "rad_recent_2"]);
    expect(entries).toHaveLength(failed.total);
  });
});
