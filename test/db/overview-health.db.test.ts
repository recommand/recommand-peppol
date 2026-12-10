import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import {
  COMPANY_ID,
  TEAM_ID,
  connectTestDatabase,
  seedDelivery,
  seedDocument,
  seedTeamAndCompany,
  testDatabaseUrl,
  truncateDocumentData,
} from "./harness";

let pool: Pool;
let getIntegrationHealth: typeof import("../../data/integration-health").getIntegrationHealth;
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
       (id, rule_id, action_index, action_type, action_version, event_id, event_type, team_id, idempotency_key,
        payload, status, last_response_status, created_at)
     VALUES ($1, $2, $3, 'webhook', 1, $4, 'peppol.document.delivery_status.v1', $5, $6, '{}', $7, $8, $9)`,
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

describe.skipIf(!testDatabaseUrl)("overview health against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    getIntegrationHealth = (await import("../../data/integration-health")).getIntegrationHealth;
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

  it("counts the last day's Peppol deliveries and today's French filings", async () => {
    await truncateDocumentData(pool);
    await pool.query(`DELETE FROM peppol_fr_reporting_declarants`);

    await seedDocument(pool, { id: "recent_delivered", createdAt: hoursAgo(2) });
    await seedDelivery(pool, { id: "p1", documentId: "recent_delivered", status: "delivered" });
    await seedDelivery(pool, { id: "e1", documentId: "recent_delivered", channel: "email", address: "a@example.com", status: "failed" });
    await seedDocument(pool, { id: "recent_unreachable", createdAt: hoursAgo(5) });
    await seedDelivery(pool, { id: "p2", documentId: "recent_unreachable", status: "failed", failureCategory: "transport" });
    await seedDocument(pool, { id: "recent_pending", createdAt: hoursAgo(1) });
    await seedDelivery(pool, { id: "p3", documentId: "recent_pending", status: "pending" });
    await seedDocument(pool, { id: "old_failed", createdAt: hoursAgo(30) });
    await seedDelivery(pool, { id: "p4", documentId: "old_failed", status: "failed", failureCategory: "transport" });

    // Filings: two today in Brussels (from 22:00 UTC yesterday), one the day before.
    const filing = async (documentId: string, createdAt: Date, status: string) => {
      await seedDocument(pool, { id: documentId, createdAt, sentOverPeppol: false });
      await pool.query(
        `INSERT INTO peppol_fr_reporting_submissions
           (id, transmitted_document_id, team_id, company_id, environment, flow_id, reference, sub_flux, operation,
            transmission_type, reporting_status)
         VALUES ($1, $1, $2, $3, 'TEST', $4, 'ref', 'sub', 'op', 'type', $5)`,
        [documentId, TEAM_ID, COMPANY_ID, `flow_${documentId}`, status]
      );
    };
    await filing("filing_filed", hoursAgo(3), "filed");
    await filing("filing_rejected", new Date("2026-10-14T22:30:00Z"), "rejected");
    await filing("filing_yesterday", new Date("2026-10-14T21:30:00Z"), "filed");
    await pool.query(
      `INSERT INTO peppol_fr_reporting_declarants
         (id, company_id, environment, siren, issuer_name, vat_regime, vat_exigibility, state)
       VALUES ('decl_1', $1, 'TEST', '123456789', 'Example SARL', 'REEL_NORMAL_MENSUEL', 'DEBITS', 'registered')`,
      [COMPANY_ID]
    );

    const health = await getIntegrationHealth(TEAM_ID, { timeZone: "Europe/Brussels", now: NOW });
    expect(health.peppol).toEqual({ deliveries: 3, delivered: 1, pending: 1, failed: 1, transportFailures: 1 });
    expect(health.frenchReporting).toEqual({
      declarants: 1,
      today: { total: 2, filed: 1, pending: 0, rejected: 1 },
    });

    const otherCompany = await getIntegrationHealth(TEAM_ID, {
      companyIds: ["cmp_someone_else"],
      timeZone: "Europe/Brussels",
      now: NOW,
    });
    expect(otherCompany.peppol.deliveries).toBe(0);
    expect(otherCompany.frenchReporting.declarants).toBe(0);
    expect((await getIntegrationHealth("team_other", { timeZone: "UTC", now: NOW })).peppol.deliveries).toBe(0);
  });
});
