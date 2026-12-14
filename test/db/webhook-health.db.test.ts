import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import {
  TEAM_ID,
  connectTestDatabase,
  seedTeamAndCompany,
  testDatabaseUrl,
  truncateDocumentData,
} from "./harness";

let pool: Pool;
let getWebhookHealth: typeof import("@core/data/rules/webhook-health").getWebhookHealth;

const NOW = new Date("2026-10-15T12:00:00Z");
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 60 * 60 * 1000);

async function seedRule(id: string, options: { teamId?: string; enabled?: boolean; actions: unknown[] }) {
  await pool.query(
    `INSERT INTO rules (id, team_id, name, enabled, event_type, condition, actions, schema_version)
     VALUES ($1, $2, $3, $4, 'peppol.document.delivery_status.v1', null, $5, 1)`,
    [id, options.teamId ?? TEAM_ID, `Rule ${id}`, options.enabled ?? true, JSON.stringify(options.actions)]
  );
}

let deliveryCount = 0;
async function seedRuleDelivery(
  ruleId: string,
  actionIndex: number,
  status: "pending" | "in_flight" | "succeeded" | "failed" | "giving_up",
  createdAt: Date,
  lastResponseStatus: number | null = null
) {
  deliveryCount += 1;
  await pool.query(
    `INSERT INTO rule_action_deliveries
       (id, rule_id, action_index, action_type, action_version, event_id, event_type, team_id,
        aggregate_type, aggregate_id, idempotency_key, payload, status, last_response_status, created_at)
     VALUES ($1, $2, $3, 'webhook', 1, $4, 'peppol.document.delivery_status.v1', $5,
             'peppol.document', 'doc_test', $6, '{}', $7, $8, $9)`,
    [
      `rad_test_${deliveryCount}`,
      ruleId,
      actionIndex,
      `evt_${deliveryCount}`,
      TEAM_ID,
      `idem_${deliveryCount}`,
      status,
      lastResponseStatus,
      createdAt,
    ]
  );
}

const webhook = (url: string) => ({ type: "webhook", version: 1, config: { url } });

describe.skipIf(!testDatabaseUrl)("webhook health against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    getWebhookHealth = (await import("@core/data/rules/webhook-health")).getWebhookHealth;
    await seedTeamAndCompany(pool);
    await pool.query(`INSERT INTO teams (id, name) VALUES ('team_other', 'Other') ON CONFLICT (id) DO NOTHING`);
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  it("finds the webhooks whose last delivery failed, and since when", async () => {
    await truncateDocumentData(pool);
    await pool.query(`DELETE FROM rules`);

    await seedRule("rule_a", {
      actions: [
        webhook("https://erp.example.com/hooks/peppol"),
        { type: "email", version: 1, config: { to: ["ops@example.com"] } },
        webhook("https://crm.example.com/hook"),
      ],
    });
    // Action 0 delivered, then failed twice: failing since the first failure after the success.
    await seedRuleDelivery("rule_a", 0, "failed", hoursAgo(30), 500);
    await seedRuleDelivery("rule_a", 0, "succeeded", hoursAgo(20), 200);
    await seedRuleDelivery("rule_a", 0, "failed", hoursAgo(3), 503);
    await seedRuleDelivery("rule_a", 0, "giving_up", hoursAgo(2), 503);
    // A delivery still under way does not hide the failure before it.
    await seedRuleDelivery("rule_a", 0, "pending", hoursAgo(1));
    // Action 2 failed and then recovered.
    await seedRuleDelivery("rule_a", 2, "failed", hoursAgo(5), 404);
    await seedRuleDelivery("rule_a", 2, "succeeded", hoursAgo(4), 200);

    // A disabled rule and another team's rule do not count.
    await seedRule("rule_disabled", { enabled: false, actions: [webhook("https://off.example.com")] });
    await seedRuleDelivery("rule_disabled", 0, "giving_up", hoursAgo(1), 500);
    await seedRule("rule_other_team", { teamId: "team_other", actions: [webhook("https://other.example.com")] });

    const health = await getWebhookHealth(TEAM_ID);
    expect(health.webhooks).toBe(2);
    expect(health.failing).toEqual([
      {
        ruleId: "rule_a",
        ruleName: "Rule rule_a",
        actionIndex: 0,
        url: "https://erp.example.com/hooks/peppol",
        failingSince: hoursAgo(3),
        lastResponseStatus: 503,
        lastError: null,
      },
    ]);
  });
});
