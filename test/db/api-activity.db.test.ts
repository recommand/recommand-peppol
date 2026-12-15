import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { Hono, type MiddlewareHandler } from "hono";
import type { Pool } from "pg";
import { TEAM_ID, connectTestDatabase, seedTeamAndCompany, testDatabaseUrl } from "./harness";

// The API activity log: which requests are recorded, how they are found, and
// how long they are kept.

let pool: Pool;
let apiRequests: typeof import("@core/data/api-requests");
let apiKeys: typeof import("@core/data/api-keys");
let app: Hono;

const KEY_ID = "key_db_test";
const OTHER_KEY_ID = "key_db_other";

/** Signs the request in as the API key in `x-test-key`, or with the session cookie when `x-test-cookie` is set. */
const fakeAuth: MiddlewareHandler = async (c, next) => {
  const key = c.req.header("x-test-key");
  if (key) {
    c.set("authenticationMethod", "apiKey");
    c.set("apiKey", { id: key, teamId: TEAM_ID });
  } else if (c.req.header("x-test-cookie")) {
    c.set("authenticationMethod", "cookie");
    c.set("apiKey", null);
  } else {
    return c.json({ success: false, errors: { root: ["Unauthorized"] } }, 401);
  }
  return next();
};

const rows = async () =>
  (
    await pool.query(
      "SELECT id, api_key_id, method, route, path, status, object_type, object_id, error_message FROM api_requests ORDER BY occurred_at, id"
    )
  ).rows;

const insertRequest = (values: {
  id: string;
  apiKeyId?: string;
  status?: number;
  occurredAt: string;
  method?: string;
  documentId?: string;
  durationMs?: number;
}) =>
  pool.query(
    `INSERT INTO api_requests (id, team_id, api_key_id, occurred_at, method, route, path, status, duration_ms, object_type, object_id)
     VALUES ($1, $2, $3, $4, $5, '/api/v1/companies', '/api/v1/companies', $6, $9, $7, $8)`,
    [
      values.id,
      TEAM_ID,
      values.apiKeyId ?? KEY_ID,
      values.occurredAt,
      values.method ?? "GET",
      values.status ?? 200,
      values.documentId ? "document" : null,
      values.documentId ?? null,
      values.durationMs ?? 10,
    ]
  );

describe.skipIf(!testDatabaseUrl)("API activity against PostgreSQL", () => {
  beforeAll(async () => {
    process.env.JWT_SECRET ??= "api-activity-test-secret";
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    apiRequests = await import("@core/data/api-requests");
    apiKeys = await import("@core/data/api-keys");
    const { requestId } = await import("@recommand/lib/request-id");
    const { startApiRequestLog } = await import("@core/lib/api-request-log");
    const { tagDocumentRequests } = await import("@peppol/lib/api-request-objects");
    await seedTeamAndCompany(pool);
    await pool.query(
      `INSERT INTO users (id, email, password_hash) VALUES ('usr_db_test', 'db@example.test', 'x') ON CONFLICT DO NOTHING`
    );
    await pool.query(
      `INSERT INTO api_keys (id, name, team_id, user_id, secret_hash) VALUES ($1, 'ERP', $3, 'usr_db_test', 'x'), ($2, 'Webshop', $3, 'usr_db_test', 'x')`,
      [KEY_ID, OTHER_KEY_ID, TEAM_ID]
    );

    startApiRequestLog();
    app = new Hono();
    app.use("/api/*", requestId());
    const v1 = new Hono();
    v1.use("*", tagDocumentRequests);
    v1.get("/documents/export", fakeAuth, (c) => c.json({ success: true }));
    v1.get("/documents/:documentId", fakeAuth, (c) => c.json({ success: true, id: c.req.param("documentId") }));
    v1.post("/companies", fakeAuth, (c) => c.json({ success: false, errors: { name: ["Required"] } }, 400));
    v1.post("/webhooks", fakeAuth, async (c) => {
      const body = await c.req.json<{ url?: string }>();
      return body.url ? c.json({ success: true }) : c.json({ success: false, errors: { url: ["Required"] } }, 400);
    });
    app.route("/api/v1", v1);
  }, 60_000);

  beforeEach(async () => {
    await apiRequests.flushApiRequests();
    await pool.query("TRUNCATE api_requests");
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("records a request made with an API key, with its route, status, error and document", async () => {
    const read = await app.request("/api/v1/documents/doc_1", { headers: { "x-test-key": KEY_ID } });
    const failed = await app.request("/api/v1/companies", { method: "POST", headers: { "x-test-key": KEY_ID } });
    await apiRequests.flushApiRequests();

    expect(await rows()).toEqual([
      {
        id: read.headers.get("Recommand-Request-Id"),
        api_key_id: KEY_ID,
        method: "GET",
        route: "/api/v1/documents/:documentId",
        path: "/api/v1/documents/doc_1",
        status: 200,
        object_type: "document",
        object_id: "doc_1",
        error_message: null,
      },
      {
        id: failed.headers.get("Recommand-Request-Id"),
        api_key_id: KEY_ID,
        method: "POST",
        route: "/api/v1/companies",
        path: "/api/v1/companies",
        status: 400,
        object_type: null,
        object_id: null,
        error_message: "name: Required",
      },
    ]);
  });

  it("keeps the query string, and the body of a failed request without its secrets", async () => {
    const post = (body: unknown) =>
      app.request("/api/v1/webhooks", {
        method: "POST",
        headers: { "x-test-key": KEY_ID, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const failedBody = { secret: "whsec_123", events: ["document.received"] };
    const failed = await post(failedBody);
    const succeeded = await post({ url: "https://example.com", secret: "whsec_123" });
    const read = await app.request("/api/v1/documents/doc_1?includeXml=true", { headers: { "x-test-key": KEY_ID } });
    await apiRequests.flushApiRequests();

    const kept = (response: Response) => apiRequests.getApiRequest(TEAM_ID, response.headers.get("Recommand-Request-Id")!);
    expect(await kept(failed)).toMatchObject({
      status: 400,
      query: null,
      requestBody: '{"secret":"[redacted]","events":["document.received"]}',
      requestBodySize: JSON.stringify(failedBody).length,
    });
    expect(await kept(succeeded)).toMatchObject({ status: 200, requestBody: null, requestBodySize: null });
    expect(await kept(read)).toMatchObject({ path: "/api/v1/documents/doc_1", query: "includeXml=true" });
  });

  it("doesn't take a path like /documents/export for a document", async () => {
    await app.request("/api/v1/documents/export", { headers: { "x-test-key": KEY_ID } });
    await apiRequests.flushApiRequests();

    expect((await rows()).map((row) => [row.route, row.object_id])).toEqual([["/api/v1/documents/export", null]]);
  });

  it("leaves out session requests and requests that failed authentication", async () => {
    await app.request("/api/v1/documents/doc_1", { headers: { "x-test-cookie": "1" } });
    const refused = await app.request("/api/v1/documents/doc_1");
    await apiRequests.flushApiRequests();

    expect(refused.status).toBe(401);
    expect(refused.headers.get("Recommand-Request-Id")).toStartWith("req_");
    expect(await rows()).toEqual([]);
  });

  it("finds requests by key, status class, method, document and period, newest first", async () => {
    await insertRequest({ id: "req_a", occurredAt: "2026-12-10T10:00:00Z", status: 200 });
    await insertRequest({ id: "req_b", occurredAt: "2026-12-11T10:00:00Z", status: 404, documentId: "doc_1" });
    await insertRequest({ id: "req_c", occurredAt: "2026-12-12T10:00:00Z", status: 500, apiKeyId: OTHER_KEY_ID, method: "POST" });
    await insertRequest({ id: "req_d", occurredAt: "2026-12-13T10:00:00Z", status: 201, apiKeyId: "key_deleted" });

    const ids = async (filters: Parameters<typeof apiRequests.listApiRequests>[1]) =>
      (await apiRequests.listApiRequests(TEAM_ID, filters, { page: 1, limit: 10 })).requests.map((request) => request.id);

    expect(await ids({})).toEqual(["req_d", "req_c", "req_b", "req_a"]);
    expect(await ids({ apiKeyId: [OTHER_KEY_ID] })).toEqual(["req_c"]);
    expect(await ids({ status: ["4xx", "5xx"] })).toEqual(["req_c", "req_b"]);
    expect(await ids({ status: ["201"] })).toEqual(["req_d"]);
    expect(await ids({ method: ["post"] })).toEqual(["req_c"]);
    expect(await ids({ objectType: "document", objectId: "doc_1" })).toEqual(["req_b"]);
    // `to` is exclusive
    expect(await ids({ from: new Date("2026-12-11T10:00:00Z"), to: new Date("2026-12-13T10:00:00Z") })).toEqual(["req_c", "req_b"]);

    const page = await apiRequests.listApiRequests(TEAM_ID, {}, { page: 2, limit: 3 });
    expect(page.requests.map((request) => request.id)).toEqual(["req_a"]);
    expect(page.pagination).toEqual({ page: 2, limit: 3, total: 4, totalPages: 2 });

    expect((await apiRequests.getApiRequest(TEAM_ID, "req_c"))?.apiKeyName).toBe("Webshop");
    expect((await apiRequests.getApiRequest(TEAM_ID, "req_d"))?.apiKeyName).toBeNull();
    expect(await apiRequests.getApiRequest("team_other", "req_c")).toBeNull();
  });

  it("sorts requests by time or duration, either way", async () => {
    await insertRequest({ id: "req_a", occurredAt: "2026-12-10T10:00:00Z", durationMs: 300 });
    await insertRequest({ id: "req_b", occurredAt: "2026-12-11T10:00:00Z", durationMs: 40 });
    await insertRequest({ id: "req_c", occurredAt: "2026-12-12T10:00:00Z", durationMs: 300 });
    await insertRequest({ id: "req_d", occurredAt: "2026-12-13T10:00:00Z", durationMs: 1200 });

    const ids = async (sort: (typeof apiRequests.API_REQUEST_SORTS)[number]) =>
      (await apiRequests.listApiRequests(TEAM_ID, {}, { page: 1, limit: 10, sort })).requests.map((request) => request.id);

    expect(await ids("-occurredAt")).toEqual(["req_d", "req_c", "req_b", "req_a"]);
    expect(await ids("occurredAt")).toEqual(["req_a", "req_b", "req_c", "req_d"]);
    // Requests that took as long stay newest first
    expect(await ids("-durationMs")).toEqual(["req_d", "req_c", "req_a", "req_b"]);
    expect(await ids("durationMs")).toEqual(["req_b", "req_c", "req_a", "req_d"]);
  });

  it("summarizes the requests the filters select, apart from status", async () => {
    expect(await apiRequests.summarizeApiRequests(TEAM_ID, {})).toEqual({ requests: 0, errors: 0, p95DurationMs: null });

    for (let i = 1; i <= 20; i++) {
      await insertRequest({
        id: `req_${String(i).padStart(2, "0")}`,
        occurredAt: `2026-12-${10 + (i % 3)}T10:00:00Z`,
        durationMs: i * 10,
        status: i % 5 === 0 ? 500 : i % 4 === 0 ? 404 : 200,
        apiKeyId: i % 2 ? KEY_ID : OTHER_KEY_ID,
      });
    }

    // Durations 10 to 200 ms: the 95th percentile lies between the two longest
    expect(await apiRequests.summarizeApiRequests(TEAM_ID, {})).toEqual({ requests: 20, errors: 8, p95DurationMs: 191 });
    expect(await apiRequests.summarizeApiRequests(TEAM_ID, { apiKeyId: [OTHER_KEY_ID] })).toEqual({
      requests: 10,
      errors: 6,
      p95DurationMs: 191,
    });
    expect((await apiRequests.summarizeApiRequests(TEAM_ID, { from: new Date("2026-12-12T00:00:00Z") })).requests).toBe(7);
    // A status filter passed along anyway is left out, so the error count keeps its meaning
    expect(
      (await apiRequests.summarizeApiRequests(TEAM_ID, { status: ["2xx"] } as Parameters<typeof apiRequests.summarizeApiRequests>[1]))
        .requests
    ).toBe(20);
    expect((await apiRequests.summarizeApiRequests("team_other", {})).requests).toBe(0);
  });

  it("gives up on a summary that runs into its time limit", async () => {
    await insertRequest({ id: "req_a", occurredAt: "2026-12-10T10:00:00Z" });
    // Another connection holds the table, so the summary waits until its time limit ends the wait
    const blocker = await pool.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("LOCK TABLE api_requests IN ACCESS EXCLUSIVE MODE");
      await expect(apiRequests.summarizeApiRequests(TEAM_ID, {}, { timeoutMs: 200 })).rejects.toBeInstanceOf(
        apiRequests.ApiRequestSummaryTimeoutError
      );
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
    // The limit applied to that query alone
    expect((await apiRequests.summarizeApiRequests(TEAM_ID, {})).requests).toBe(1);
  });

  it("serves the summary from a cache for a minute", async () => {
    const { getApiRequestSummary } = await import("@core/lib/api-request-summary");
    const filters = { from: new Date("2026-12-01T00:00:00Z"), method: ["PATCH"] };
    await insertRequest({ id: "req_a", occurredAt: "2026-12-10T10:00:00Z", method: "PATCH", status: 500 });

    const first = await getApiRequestSummary(TEAM_ID, filters);
    expect(first).toMatchObject({ value: { requests: 1, errors: 1, timedOut: false }, updating: false });

    await insertRequest({ id: "req_b", occurredAt: "2026-12-10T11:00:00Z", method: "PATCH" });
    // The same filters, given in another order and case, use the same cached figures
    const second = await getApiRequestSummary(TEAM_ID, { method: ["patch"], from: new Date("2026-12-01T00:00:00Z") });
    expect(second.value).toEqual(first.value);
    expect(second.computedAt).toEqual(first.computedAt);
  });

  const logEntry = (id: string, values: Partial<Parameters<typeof apiRequests.recordApiRequest>[0]> = {}) => ({
    id,
    teamId: TEAM_ID,
    apiKeyId: KEY_ID,
    occurredAt: new Date("2026-12-15T12:00:00Z"),
    method: "GET",
    route: "/api/v1/companies",
    path: "/api/v1/companies",
    status: 200,
    durationMs: 10,
    ...values,
  });

  it("writes the rest of a batch when the database refuses some of its entries", async () => {
    const errors = mock(() => undefined);
    const consoleError = console.error;
    console.error = errors;
    try {
      for (let i = 0; i < 20; i++) apiRequests.recordApiRequest(logEntry(`req_ok_${String(i).padStart(2, "0")}`));
      apiRequests.recordApiRequest(logEntry("req_nul", { status: 400, path: "/api/v1/companies\0", errorMessage: "name: a\0b" }));
      apiRequests.recordApiRequest(logEntry("req_deleted_team", { teamId: "team_deleted" }));
      apiRequests.recordApiRequest(logEntry("req_out_of_range", { durationMs: 2 ** 31 }));
      await apiRequests.flushApiRequests();
    } finally {
      console.error = consoleError;
    }

    const written = await rows();
    expect(written.map((row) => row.id)).toEqual(["req_nul", ...Array.from({ length: 20 }, (_, i) => `req_ok_${String(i).padStart(2, "0")}`)]);
    const nul = written.find((row) => row.id === "req_nul");
    expect([nul?.path, nul?.error_message]).toEqual(["/api/v1/companies\uFFFD", "name: a\uFFFDb"]);
    // The entry of the deleted team goes without a word, as the team's other entries did
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String((errors.mock.calls[0] as unknown[])[0])).toContain("Left out 1 API request log entries the database refused (22003");
    expect((errors.mock.calls[0] as unknown[])[1]).toBe("req_out_of_range");
  });

  it("keeps entries waiting while the database can't take them, and writes them on the next try", async () => {
    const consoleError = console.error;
    console.error = mock(() => undefined);
    try {
      await pool.query("ALTER TABLE api_requests RENAME TO api_requests_away");
      apiRequests.recordApiRequest(logEntry("req_waiting"));
      await apiRequests.flushApiRequests();
    } finally {
      await pool.query("ALTER TABLE api_requests_away RENAME TO api_requests");
      console.error = consoleError;
    }
    expect(await rows()).toEqual([]);

    await apiRequests.flushApiRequests();
    expect((await rows()).map((row) => row.id)).toEqual(["req_waiting"]);
  });

  it("deletes requests older than 30 days", async () => {
    const now = new Date("2026-12-31T12:00:00Z");
    await insertRequest({ id: "req_old", occurredAt: "2026-11-30T11:59:59Z" });
    await insertRequest({ id: "req_kept", occurredAt: "2026-12-01T12:00:01Z" });

    expect(await apiRequests.purgeExpiredApiRequests(now)).toBe(1);
    expect((await rows()).map((row) => row.id)).toEqual(["req_kept"]);
  });

  it("notes when a key was last used, at most once every few minutes", async () => {
    const lastUsed = async () =>
      (await pool.query("SELECT last_used_at FROM api_keys WHERE id = $1", [KEY_ID])).rows[0].last_used_at as Date | null;

    await apiKeys.recordApiKeyUse({ id: KEY_ID, lastUsedAt: null });
    const first = await lastUsed();
    expect(first).toBeInstanceOf(Date);

    await apiKeys.recordApiKeyUse({ id: KEY_ID, lastUsedAt: first });
    expect(await lastUsed()).toEqual(first);

    await apiKeys.recordApiKeyUse({ id: KEY_ID, lastUsedAt: new Date(Date.now() - 6 * 60_000) });
    expect((await lastUsed())!.getTime()).toBeGreaterThan(first!.getTime());
  });
});
