import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { z } from "zod";
import {
  TEAM_ID,
  connectTestDatabase,
  seedTeamAndCompany,
  testDatabaseUrl,
  truncateDocumentData,
} from "./harness";

// What a rule's deliveries keep of each try: the endpoint's status, the start of its
// answer, how long it took, and which document the event was about. The webhook
// endpoints are a local server, so every answer is a real HTTP response.

const EVENT_TYPE = "test.document.attempts.v1";
const RULE_ID = "rul_attempts";
const DOCUMENT_ID = "doc_attempts";

let pool: Pool;
let server: ReturnType<typeof Bun.serve>;
let flakyStatus = 503;
const received: { path: string; headers: Headers; body: string }[] = [];
let core: {
  dispatchRulesForEvent: typeof import("@core/data/rules/rules").dispatchRulesForEvent;
  listRuleDeliveryAttempts: typeof import("@core/data/rules/rules").listRuleDeliveryAttempts;
  retryRuleDelivery: typeof import("@core/data/rules/rules").retryRuleDelivery;
  processRuleDeliveries: typeof import("@core/data/rules/deliveries").processRuleDeliveries;
  pruneRuleDeliveryAttempts: typeof import("@core/data/rules/retention").pruneRuleDeliveryAttempts;
  sendRuleTestEvent: typeof import("@core/data/rules/test-events").sendRuleTestEvent;
  getWebhookHealth: typeof import("@core/data/rules/webhook-health").getWebhookHealth;
  getLastRuleDeliveries: typeof import("@core/data/rules/rules").getLastRuleDeliveries;
  RESPONSE_BODY_LIMIT_BYTES: number;
  RULE_DELIVERY_MAX_ATTEMPTS: number;
};

/**
 * A new delivery is due from the moment it was stored, in microseconds, and the
 * worker compares with the current time in milliseconds: processed within the
 * same millisecond, it is not due yet. Production picks it up on the next run.
 */
const waitPastDispatch = () => Bun.sleep(5);

async function deliveries() {
  const result = await pool.query(
    `SELECT id, action_index, action_type, status, attempts, aggregate_type, aggregate_id, target,
            last_response_status, last_duration_ms, last_error
     FROM rule_action_deliveries WHERE rule_id = $1 ORDER BY action_index`,
    [RULE_ID]
  );
  return result.rows;
}

describe.skipIf(!testDatabaseUrl)("rule delivery attempts against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    mock.module("@core/lib/email", () => ({
      sendEmail: async () => ({ success: true, messageId: "pm_message_1" }),
    }));
    mock.module("@core/emails", () => ({
      getEmailTemplate: async () => ({ subject: () => "Subject", render: () => "<p>Body</p>" }),
    }));

    server = Bun.serve({
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        received.push({ path, headers: request.headers, body: await request.text() });
        if (path === "/ok") return new Response("thanks", { status: 200 });
        if (path === "/flaky") return new Response("x".repeat(10_000), { status: flakyStatus });
        return new Response(JSON.stringify({ error: "no such hook" }), { status: 404 });
      },
    });

    const rules = await import("@core/data/rules/rules");
    const processor = await import("@core/data/rules/deliveries");
    const { registerEventType, getEventTypeDefinition } = await import("@core/data/rules/events");
    const retention = await import("@core/data/rules/retention");
    core = {
      dispatchRulesForEvent: rules.dispatchRulesForEvent,
      listRuleDeliveryAttempts: rules.listRuleDeliveryAttempts,
      retryRuleDelivery: rules.retryRuleDelivery,
      processRuleDeliveries: processor.processRuleDeliveries,
      pruneRuleDeliveryAttempts: retention.pruneRuleDeliveryAttempts,
      sendRuleTestEvent: (await import("@core/data/rules/test-events")).sendRuleTestEvent,
      getWebhookHealth: (await import("@core/data/rules/webhook-health")).getWebhookHealth,
      getLastRuleDeliveries: rules.getLastRuleDeliveries,
      RESPONSE_BODY_LIMIT_BYTES: processor.RESPONSE_BODY_LIMIT_BYTES,
      RULE_DELIVERY_MAX_ATTEMPTS: processor.RULE_DELIVERY_MAX_ATTEMPTS,
    };
    if (!getEventTypeDefinition(EVENT_TYPE)) {
      registerEventType({
        type: EVENT_TYPE,
        aggregateType: "peppol.document",
        payload: z.object({ documentId: z.string() }),
        conditionFields: [],
        webhook: { eventType: "document.attempts", project: (event) => ({ id: event.aggregateId }) },
        email: { template: "test-template" },
        sample: () => ({ aggregateId: "doc_sample", payload: { documentId: "doc_sample" } }),
      });
    }

    await seedTeamAndCompany(pool);
  }, 60_000);

  afterAll(async () => {
    server?.stop(true);
    await pool?.end();
  });

  it("keeps every attempt, with the answer, the time taken and the document", async () => {
    await truncateDocumentData(pool);
    await pool.query(`DELETE FROM rules`);
    const base = `http://127.0.0.1:${server.port}`;
    await pool.query(
      `INSERT INTO rules (id, team_id, name, enabled, event_type, condition, actions, schema_version)
       VALUES ($1, $2, 'Attempts', true, $3, null, $4, 1)`,
      [
        RULE_ID,
        TEAM_ID,
        EVENT_TYPE,
        JSON.stringify([
          { type: "webhook", version: 1, config: { url: `${base}/ok` } },
          { type: "webhook", version: 1, config: { url: `${base}/flaky` } },
          { type: "webhook", version: 1, config: { url: `${base}/gone` } },
          { type: "email", version: 1, config: { to: ["ops@example.com"] } },
        ]),
      ]
    );

    const { db } = await import("@recommand/db");
    await core.dispatchRulesForEvent(
      {
        id: "ev_attempts_1",
        type: EVENT_TYPE,
        teamId: TEAM_ID,
        aggregateType: "peppol.document",
        aggregateId: DOCUMENT_ID,
        correlationId: null,
        idempotencyKey: "idem_attempts_1",
        payload: { documentId: DOCUMENT_ID },
        createdAt: new Date().toISOString(),
      },
      db
    );
    await waitPastDispatch();
    expect(await core.processRuleDeliveries()).toBe(4);

    const [ok, flaky, gone, email] = await deliveries();
    for (const delivery of [ok, flaky, gone, email]) {
      expect(delivery.aggregate_type).toBe("peppol.document");
      expect(delivery.aggregate_id).toBe(DOCUMENT_ID);
      expect(delivery.attempts).toBe(1);
      expect(delivery.last_duration_ms).toBeGreaterThanOrEqual(0);
    }
    expect(ok).toMatchObject({ status: "succeeded", last_response_status: 200, last_error: null });
    // A 503 is retried; a 404 is not.
    expect(flaky).toMatchObject({ status: "failed", last_response_status: 503 });
    expect(gone).toMatchObject({ status: "giving_up", last_response_status: 404 });
    // An email has no HTTP status of the recipient's.
    expect(email).toMatchObject({ status: "succeeded", last_response_status: null });

    const [okAttempt] = (await core.listRuleDeliveryAttempts(TEAM_ID, RULE_ID, ok.id))!;
    expect(ok.target).toBe(`${base}/ok`);
    expect(email.target).toBe("ops@example.com");
    expect(okAttempt).toMatchObject({
      attempt: 1,
      target: `${base}/ok`,
      succeeded: true,
      responseStatus: 200,
      responseBody: "thanks",
      responseBodyTruncated: false,
      error: null,
      details: {},
    });

    const [goneAttempt] = (await core.listRuleDeliveryAttempts(TEAM_ID, RULE_ID, gone.id))!;
    expect(goneAttempt).toMatchObject({
      succeeded: false,
      responseStatus: 404,
      responseBody: JSON.stringify({ error: "no such hook" }),
      error: "Webhook responded with status 404",
    });

    const [emailAttempt] = (await core.listRuleDeliveryAttempts(TEAM_ID, RULE_ID, email.id))!;
    expect(emailAttempt).toMatchObject({
      succeeded: true,
      responseStatus: null,
      responseBody: null,
      details: { emailMessageId: "pm_message_1" },
    });

    // A long answer is cut off at the limit, and says so.
    const [firstFlaky] = (await core.listRuleDeliveryAttempts(TEAM_ID, RULE_ID, flaky.id))!;
    expect(firstFlaky.responseBody).toHaveLength(core.RESPONSE_BODY_LIMIT_BYTES);
    expect(firstFlaky.responseBodyTruncated).toBe(true);

    // Sent again by hand once the endpoint is back: a second attempt, not a replaced first.
    flakyStatus = 200;
    await core.retryRuleDelivery(TEAM_ID, RULE_ID, flaky.id);
    expect(await core.processRuleDeliveries()).toBe(1);
    const flakyAttempts = (await core.listRuleDeliveryAttempts(TEAM_ID, RULE_ID, flaky.id))!;
    expect(flakyAttempts.map((attempt) => [attempt.attempt, attempt.succeeded, attempt.responseStatus])).toEqual([
      [1, false, 503],
      [2, true, 200],
    ]);
    const after = (await deliveries())[1];
    expect(after).toMatchObject({ status: "succeeded", attempts: 2, last_response_status: 200, last_error: null });
  });

  it("does not show one team the attempts of another team's delivery", async () => {
    const [ok] = await deliveries();
    expect(await core.listRuleDeliveryAttempts("team_other", RULE_ID, ok.id)).toBeNull();
    expect(await core.listRuleDeliveryAttempts(TEAM_ID, "rul_other", ok.id)).toBeNull();
  });

  it("deletes attempts past the retention period and keeps the deliveries", async () => {
    const [ok, flaky] = await deliveries();
    const now = new Date();
    const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    // The first attempt at the flaky delivery is old; its retry and the other attempts are not.
    await pool.query(
      `UPDATE rule_action_delivery_attempts SET created_at = $1 WHERE delivery_id = $2 AND attempt = 1`,
      [daysAgo(91), flaky.id]
    );

    expect(await core.pruneRuleDeliveryAttempts(now, 90)).toBe(1);

    const flakyAttempts = (await core.listRuleDeliveryAttempts(TEAM_ID, RULE_ID, flaky.id))!;
    expect(flakyAttempts.map((attempt) => attempt.attempt)).toEqual([2]);
    expect(await core.listRuleDeliveryAttempts(TEAM_ID, RULE_ID, ok.id)).toHaveLength(1);
    expect(await deliveries()).toHaveLength(4);
    expect(await core.pruneRuleDeliveryAttempts(now, 90)).toBe(0);
  });

  it("sends a test event through every action now, marked as a test, outside health", async () => {
    await truncateDocumentData(pool);
    await pool.query(`DELETE FROM rules`);
    const base = `http://127.0.0.1:${server.port}`;
    // A condition no sample matches: a test ignores it.
    await pool.query(
      `INSERT INTO rules (id, team_id, name, enabled, event_type, condition, actions, schema_version)
       VALUES ('rul_test', $1, 'Test me', true, $2, $3, $4, 1)`,
      [
        TEAM_ID,
        EVENT_TYPE,
        JSON.stringify({ version: 1, match: { "payload.documentId": { eq: "never" } } }),
        JSON.stringify([
          { type: "webhook", version: 1, config: { url: `${base}/gone` } },
          { type: "email", version: 1, config: { to: ["ops@example.com"] } },
        ]),
      ]
    );
    received.length = 0;

    const result = (await core.sendRuleTestEvent(TEAM_ID, "rul_test"))!;
    expect(result.event).toMatchObject({ type: EVENT_TYPE, aggregateId: "doc_sample", test: true });
    const [webhook, email] = result.deliveries;
    // A failed test is final at once: no retry is queued.
    expect(webhook).toMatchObject({ isTest: true, status: "giving_up", lastResponseStatus: 404, attempts: 1 });
    expect(webhook.attempt).toMatchObject({ responseStatus: 404, succeeded: false, target: `${base}/gone` });
    expect(email).toMatchObject({ isTest: true, status: "succeeded", target: "ops@example.com" });

    // The receiver can tell it is a test, from the header and from the body.
    const [request] = received;
    expect(request.headers.get("x-test-event")).toBe("true");
    expect(JSON.parse(request.body)).toEqual({ id: "doc_sample", test: true });

    // A failing test does not make the webhook failing, nor the rule's last delivery.
    expect((await core.getWebhookHealth(TEAM_ID)).failing).toEqual([]);
    expect((await core.getLastRuleDeliveries(TEAM_ID, ["rul_test"])).has("rul_test")).toBe(false);
    // Nothing is left for the worker.
    expect(await core.processRuleDeliveries()).toBe(0);
  });

  it("does not test a rule of another team", async () => {
    expect(await core.sendRuleTestEvent("team_other", "rul_test")).toBeNull();
  });

  it("retries a failing webhook after 30 s, 1 min, 5 min, 30 min and 2 h, then gives up", async () => {
    flakyStatus = 503;
    const ruleId = "rul_retry_schedule";
    await pool.query(
      `INSERT INTO rules (id, team_id, name, enabled, event_type, condition, actions, schema_version)
       VALUES ($1, $2, 'Retry schedule', true, $3, null, $4, 1)`,
      [ruleId, TEAM_ID, EVENT_TYPE, JSON.stringify([{ type: "webhook", version: 1, config: { url: `http://127.0.0.1:${server.port}/flaky` } }])]
    );
    const { db } = await import("@recommand/db");
    await core.dispatchRulesForEvent(
      {
        id: "ev_retry_schedule",
        type: EVENT_TYPE,
        teamId: TEAM_ID,
        aggregateType: "peppol.document",
        aggregateId: DOCUMENT_ID,
        correlationId: null,
        idempotencyKey: "idem_retry_schedule",
        payload: { documentId: DOCUMENT_ID },
        createdAt: new Date().toISOString(),
      },
      db
    );
    const row = async () =>
      (await pool.query(`SELECT id, status, attempts, retry_at FROM rule_action_deliveries WHERE rule_id = $1`, [ruleId])).rows[0];
    await waitPastDispatch();

    const waits: number[] = [];
    for (let attempt = 1; attempt <= 6; attempt++) {
      const startedAt = Date.now();
      expect(await core.processRuleDeliveries()).toBe(1);
      const delivery = await row();
      expect(delivery.attempts).toBe(attempt);
      if (attempt < 6) {
        expect(delivery.status).toBe("failed");
        // To the nearest second; the attempt itself takes a moment.
        waits.push(Math.round((new Date(delivery.retry_at).getTime() - startedAt) / 1000));
        await pool.query(`UPDATE rule_action_deliveries SET retry_at = now() - interval '1 second' WHERE id = $1`, [delivery.id]);
      } else {
        expect(delivery.status).toBe("giving_up");
      }
    }
    expect(waits).toEqual([30, 60, 5 * 60, 30 * 60, 2 * 60 * 60]);
    expect(core.RULE_DELIVERY_MAX_ATTEMPTS).toBe(6);
  });
});
