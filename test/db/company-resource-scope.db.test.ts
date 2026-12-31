import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Hono } from "hono";
import type { Pool } from "pg";
import { COMPANY_ID, TEAM_ID, connectTestDatabase, seedTeamAndCompany, testDatabaseUrl } from "./harness";

// An API key can hold a permission for some of the team's companies only. These tests take a key
// limited to one company and point it at everything of another company in the same team: by the
// path, by a query parameter, by a body, and through the lists and bulk routes that name no
// company at all. Nothing of the other company may come back or change.

const OTHER_COMPANY_ID = "cmp_db_other";
const OWN_DOCUMENT_ID = "doc_own";
const OTHER_DOCUMENT_ID = "doc_other";
const LIMITED_KEY = "key_limited";
const TEAM_KEY = "key_team";

let pool: Pool;
let peppol: Hono;
let ownWebhookId: string;
let otherWebhookId: string;
let teamWebhookId: string;

const basic = (id: string) => ({ Authorization: `Basic ${btoa(`${id}:secret_${id}`)}` });

const seedDocument = async (id: string, companyId: string) => {
  await pool.query(
    `INSERT INTO peppol_transmitted_documents
       (id, team_id, company_id, direction, sender_id, receiver_id, doc_type_id, process_id, country_c1,
        access_point_provider, smp_provider, sent_over_peppol, sent_over_email, type, xml_location, attachments_location, created_at)
     VALUES ($1, $2, $3, 'incoming', '0225:123456789', '0208:987654321', 'doc-type', 'process', 'FR',
             'recommand-ap1', 'at-shared-smp-fr', true, false, 'invoice', 'none', 'none', now() - interval '1 hour')`,
    [id, TEAM_ID, companyId]
  );
};

const documentIds = async () =>
  (await pool.query("SELECT id FROM peppol_transmitted_documents ORDER BY id")).rows.map((row) => row.id as string);

/** A key that holds every exchange permission, and the one to read API keys: the ones about a company for `companyIds` only, or for the whole team without them. */
const seedKey = async (id: string, companyIds?: string[]) => {
  const { getRegisteredPermissionsByScope } = await import("@core/lib/permissions");
  const permissions = getRegisteredPermissionsByScope("team").filter((permission) => permission.id.startsWith("exchange.") || permission.id === "core.api_keys.read");
  const secretHash = await Bun.password.hash(`secret_${id}`, { algorithm: "bcrypt", cost: 4 });
  await pool.query(
    `INSERT INTO api_keys (id, name, user_id, team_id, type, secret_hash) VALUES ($1, $1, 'usr_owner', $2, 'basic', $3)`,
    [id, TEAM_ID, secretHash]
  );
  const limited = companyIds ? permissions.filter((permission) => permission.resourceScopeType).map((permission) => permission.id) : [];
  await pool.query(
    `INSERT INTO principal_permissions (principal_type, principal_id, team_id, permission_id, resource_scope_access)
     SELECT 'api_key', $1, $2, id, CASE WHEN id = ANY($4::text[]) THEN 'selected' ELSE 'all' END::resource_scope_accesses
     FROM unnest($3::text[]) AS id`,
    [id, TEAM_ID, permissions.map((permission) => permission.id), limited]
  );
  await pool.query(
    `INSERT INTO principal_permission_resource_scopes (principal_type, principal_id, team_id, permission_id, resource_type, resource_id)
     SELECT 'api_key', $1, $2, permission_id, 'exchange.company', company_id
     FROM unnest($3::text[]) AS permission_id CROSS JOIN unnest($4::text[]) AS company_id`,
    [id, TEAM_ID, limited, companyIds ?? []]
  );
};

const request = async (key: string, method: string, path: string, body?: unknown) => {
  const response = await peppol.request(`/v1${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...basic(key), "Content-Type": "application/json" },
    method,
  });

  return { body: (await response.json().catch(() => null)) as any, status: response.status };
};

const deleted = { body: { success: true }, status: 200 };

const notFound = (what: string) => ({ body: { errors: { root: [`${what} not found`] }, success: false }, status: 404 });

/** The refusal of a request that needs the whole team, or asks for a company out of reach in its query or body. */
const outside = (permissionId: string) => ({
  body: {
    code: "outside_resource_scope",
    errors: { root: [`This credential holds the ${permissionId} permission for some resources only, and this request needs more than those.`] },
    success: false,
  },
  status: 403,
});

describe.skipIf(!testDatabaseUrl)("a key limited to one company against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    process.env.JWT_SECRET ??= "company-resource-scope-test-secret";
    ({ default: peppol } = await import("../../index"));
    // Registered when the app starts, and a webhook is a rule for every event a webhook can receive
    (await import("../../lib/event-types")).registerPeppolEventTypes();
    await seedTeamAndCompany(pool);
    await pool.query(
      `INSERT INTO peppol_companies (id, team_id, name, address, postal_code, city, country, access_point_provider, smp_provider)
       VALUES ($1, $2, 'Other SARL', '2 Rue', '75002', 'Paris', 'FR', 'at-shared-ap-fr', 'at-shared-smp-fr')`,
      [OTHER_COMPANY_ID, TEAM_ID]
    );
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE users, api_keys, principal_permissions, user_permissions, rules, peppol_transmitted_documents CASCADE");
    await pool.query(`INSERT INTO users (id, email, password_hash) VALUES ('usr_owner', 'owner@example.com', 'unused')`);
    await pool.query(`INSERT INTO team_members (team_id, user_id) VALUES ($1, 'usr_owner')`, [TEAM_ID]);
    const { getRegisteredPermissionsByScope } = await import("@core/lib/permissions");
    await pool.query(
      `INSERT INTO user_permissions (user_id, team_id, permission_id) SELECT 'usr_owner', $1, unnest($2::text[])`,
      [TEAM_ID, getRegisteredPermissionsByScope("team").map((permission) => permission.id)]
    );
    await seedKey(LIMITED_KEY, [COMPANY_ID]);
    await seedKey(TEAM_KEY);
    await seedDocument(OWN_DOCUMENT_ID, COMPANY_ID);
    await seedDocument(OTHER_DOCUMENT_ID, OTHER_COMPANY_ID);
    const { createWebhook } = await import("../../data/webhooks");
    ownWebhookId = (await createWebhook({ companyId: COMPANY_ID, teamId: TEAM_ID, url: "https://example.com/own" })).id;
    otherWebhookId = (await createWebhook({ companyId: OTHER_COMPANY_ID, teamId: TEAM_ID, url: "https://example.com/other" })).id;
    teamWebhookId = (await createWebhook({ teamId: TEAM_ID, url: "https://example.com/team" })).id;
  });

  it("answers every route that names the other company, its document or its webhook as for one that doesn't exist", async () => {
    const routes = [...new Set(peppol.routes.filter((route) => route.method !== "ALL").map((route) => `${route.method} ${route.path}`))];
    const call = async (method: string, path: string, ids: { companyId: string; documentId: string; webhookId: string }) => {
      const response = await peppol.request(
        path
          .replace(":teamId", TEAM_ID)
          .replace(":companyId", ids.companyId)
          .replace(":documentId", ids.documentId)
          .replace(":webhookId", ids.webhookId)
          .replace(/:\w+/g, "unknown"),
        {
          body: ["DELETE", "GET"].includes(method) ? undefined : "{}",
          headers: { ...basic(LIMITED_KEY), "Content-Type": "application/json" },
          method,
        }
      );

      return { body: await response.json().catch(() => null), status: response.status };
    };
    const answers = await Promise.all(routes.map(async (route) => {
      const [method, path] = route.split(" ") as [string, string];
      const other = await call(method, path, { companyId: OTHER_COMPANY_ID, documentId: OTHER_DOCUMENT_ID, webhookId: otherWebhookId });
      const missing = await call(method, path, { companyId: "cmp_missing", documentId: "doc_missing", webhookId: "missing" });

      return { missing, name: route.replace(/ \/(peppol|v1)\//, " /"), named: /:(companyId|documentId|webhookId)\b/.test(path), other };
    }));

    // What the key can't reach answers exactly as what doesn't exist, so the key can't tell which of the two it asked for
    const told = answers.filter(({ missing, named, other }) => named && JSON.stringify(other) !== JSON.stringify(missing));
    expect(told.map(({ missing, name, other }) => ({ missing, name, other }))).toEqual([]);
    // And that answer is a refusal, except where deleting what isn't there succeeds without deleting anything
    const found = answers.filter(({ named, other }) => named && other.status !== 404).map(({ name, other }) => `${name} ${other.status}`);
    expect([...new Set(found)].toSorted()).toEqual([
      "DELETE /:teamId/documents/:documentId 200",
      "DELETE /:teamId/webhooks/:webhookId 200",
      "DELETE /documents/:documentId 200",
      "DELETE /webhooks/:webhookId 200",
    ]);
    expect((await request(TEAM_KEY, "GET", `/webhooks/${otherWebhookId}`)).status).toBe(200);

    const open = answers.map(({ name, named, other }) => (named || other.body?.code === "outside_resource_scope" ? null : name));
    // Every other route is listed here unless it refused the key, as it needs the whole team. A new route that
    // takes a company, a document or a webhook belongs in none of these lists: it names its company to
    // `requirePermission`, and is held to the above.
    expect([...new Set(open.filter((route) => route !== null))].toSorted()).toEqual([
      // Without team data: they serve no team, or only what the team may use
      "GET /:teamId/entitlements",
      "GET /:teamId/playground",
      "GET /:teamId/team-extension",
      "GET /companies/verification/:companyVerificationLogId/context",
      "GET /companies/verification/:companyVerificationLogId/status",
      "GET /mcp/downloads/:token",
      "GET /playgrounds/current",
      "GET /receivingCapabilities",
      "GET /vat-lookup",
      "POST /:teamId/verify",
      "POST /companies/verification/:companyVerificationLogId/continue",
      "POST /companies/verification/:companyVerificationLogId/forward",
      "POST /companies/verification/:companyVerificationLogId/mandate-draft",
      "POST /companies/verification/:companyVerificationLogId/restart-id-verification",
      "POST /companies/verification/:companyVerificationLogId/start-payment",
      "POST /companies/verification/:companyVerificationLogId/submit-identity-form",
      "POST /companies/verification/:companyVerificationLogId/submit-playground-verification",
      "POST /internal/arratech",
      "POST /internal/didit",
      "POST /internal/mollie-verification",
      "POST /internal/postmark",
      "POST /internal/receiveDocument",
      "POST /playgrounds",
      "POST /search-peppol-directory",
      "POST /searchPeppolDirectory",
      "POST /verify",
      "POST /verify-document-support",
      "POST /verifyDocumentSupport",
      // The public enterprise register, which reads nothing of the team
      "GET /:teamId/vat-lookup",
      // What belongs to the team, not to a company: its permissions are held for the whole team or not at all
      "DELETE /:teamId/customers/:customerId",
      "DELETE /:teamId/integrations/:integrationId",
      "DELETE /:teamId/labels/:labelId",
      "DELETE /:teamId/suppliers/:supplierId",
      "DELETE /:teamId/suppliers/:supplierId/labels/:labelId",
      "DELETE /customers/:customerId",
      "DELETE /integrations/:integrationId",
      "DELETE /labels/:labelId",
      "DELETE /suppliers/:supplierId",
      "DELETE /suppliers/:supplierId/labels/:labelId",
      "GET /:teamId/api-activity",
      "GET /:teamId/api-activity/:requestId",
      "GET /:teamId/api-activity/summary",
      "GET /:teamId/customers",
      "GET /:teamId/customers/:customerId",
      "GET /:teamId/integrations",
      "GET /:teamId/integrations/:integrationId",
      "GET /:teamId/integrations/:integrationId/task-logs",
      "GET /:teamId/labels",
      "GET /:teamId/labels/:labelId",
      "GET /:teamId/suppliers",
      "GET /:teamId/suppliers/:supplierId",
      "GET /customers",
      "GET /customers/:customerId",
      "GET /integrations",
      "GET /integrations/:integrationId",
      "GET /integrations/:integrationId/task-logs",
      "GET /labels",
      "GET /labels/:labelId",
      "GET /suppliers",
      "GET /suppliers/:supplierId",
      "POST /:teamId/customers",
      "POST /:teamId/integrations",
      "POST /:teamId/integrations/:integrationId/reset-state",
      "POST /:teamId/labels",
      "POST /:teamId/suppliers",
      "POST /:teamId/suppliers/:supplierId/labels/:labelId",
      "POST /customers",
      "POST /integrations",
      "POST /integrations/:integrationId/reset-state",
      "POST /labels",
      "POST /suppliers",
      "POST /suppliers/:supplierId/labels/:labelId",
      "PUT /:teamId/integrations/:integrationId",
      "PUT /:teamId/labels/:labelId",
      "PUT /integrations/:integrationId",
      "PUT /labels/:labelId",
      // Lists and bulk routes, which narrow to the companies in reach themselves; the tests below hold them to it
      "DELETE /:teamId/documents/bulk-delete",
      "GET /:teamId/companies",
      "GET /:teamId/documents",
      "GET /:teamId/documents/count",
      "GET /:teamId/documents/feed",
      "GET /:teamId/inbox",
      "GET /:teamId/overview/stats",
      "GET /:teamId/webhooks",
      "GET /companies",
      "GET /documents",
      "GET /inbox",
      "GET /webhooks",
      "POST /:teamId/documents/bulk-assign-label/:labelId",
      "POST /:teamId/documents/bulk-export",
      "POST /:teamId/documents/bulk-mark-as-read",
      "POST /:teamId/documents/export",
      "POST /:teamId/webhooks",
      "POST /documents/export",
      "POST /webhooks",
    ].toSorted());
  }, 120_000);

  it("reaches its own company, document and webhook by their paths", async () => {
    expect((await request(LIMITED_KEY, "GET", `/companies/${COMPANY_ID}`)).status).toBe(200);
    expect((await request(LIMITED_KEY, "GET", `/documents/${OWN_DOCUMENT_ID}`)).status).toBe(200);
    expect((await request(LIMITED_KEY, "GET", `/webhooks/${ownWebhookId}`)).status).toBe(200);
    expect((await request(LIMITED_KEY, "GET", `/companies/${COMPANY_ID}/identifiers`)).status).toBe(200);
  });

  it("is told that what it can't reach doesn't exist, in the words it hears for what doesn't", async () => {
    expect(await request(LIMITED_KEY, "GET", `/companies/${OTHER_COMPANY_ID}`)).toEqual(notFound("Company"));
    expect(await request(LIMITED_KEY, "GET", "/companies/cmp_missing")).toEqual(notFound("Company"));
    expect(await request(LIMITED_KEY, "GET", `/companies/${OTHER_COMPANY_ID}/identifiers`)).toEqual(notFound("Company"));
    expect(await request(LIMITED_KEY, "GET", `/documents/${OTHER_DOCUMENT_ID}`)).toEqual(notFound("Document"));
    expect(await request(LIMITED_KEY, "GET", "/documents/doc_missing")).toEqual(notFound("Document"));
    expect(await request(LIMITED_KEY, "GET", `/webhooks/${otherWebhookId}`)).toEqual(notFound("Webhook"));
    expect(await request(LIMITED_KEY, "GET", "/webhooks/missing")).toEqual(notFound("Webhook"));
    // A webhook for every company of the team is as out of reach as another company's
    expect(await request(LIMITED_KEY, "GET", `/webhooks/${teamWebhookId}`)).toEqual(notFound("Webhook"));

    // Nothing was deleted, and the key that reaches the whole team still finds all of it
    expect(await documentIds()).toEqual([OTHER_DOCUMENT_ID, OWN_DOCUMENT_ID]);
    expect((await request(TEAM_KEY, "GET", `/companies/${OTHER_COMPANY_ID}`)).status).toBe(200);
    expect((await request(TEAM_KEY, "GET", `/documents/${OTHER_DOCUMENT_ID}`)).status).toBe(200);
    expect((await request(TEAM_KEY, "GET", `/webhooks/${otherWebhookId}`)).status).toBe(200);
    expect((await request(TEAM_KEY, "GET", `/webhooks/${teamWebhookId}`)).status).toBe(200);

    // The refusals are still recorded as what they are, for the team's own audit log
    const { rows } = await pool.query("SELECT DISTINCT reason_code FROM audit_events WHERE outcome = 'denied'");
    expect(rows).toEqual([{ reason_code: "outside_resource_scope" }]);
  });

  it("deletes what it can't reach as what doesn't exist: with success, and without deleting it", async () => {
    expect(await request(LIMITED_KEY, "DELETE", `/documents/${OTHER_DOCUMENT_ID}`)).toEqual(deleted);
    expect(await request(LIMITED_KEY, "DELETE", `/webhooks/${otherWebhookId}`)).toEqual(deleted);
    // A webhook for every company of the team is as out of reach as another company's
    expect(await request(LIMITED_KEY, "DELETE", `/webhooks/${teamWebhookId}`)).toEqual(deleted);

    expect(await documentIds()).toEqual([OTHER_DOCUMENT_ID, OWN_DOCUMENT_ID]);
    expect((await request(TEAM_KEY, "GET", `/webhooks/${otherWebhookId}`)).status).toBe(200);
    expect((await request(TEAM_KEY, "GET", `/webhooks/${teamWebhookId}`)).status).toBe(200);
  });

  it("retries a delete of its own document or webhook with success, as for a key that reaches the whole team", async () => {
    expect(await request(LIMITED_KEY, "DELETE", `/documents/${OWN_DOCUMENT_ID}`)).toEqual(deleted);
    expect(await request(LIMITED_KEY, "DELETE", `/documents/${OWN_DOCUMENT_ID}`)).toEqual(deleted);
    expect(await request(LIMITED_KEY, "DELETE", `/webhooks/${ownWebhookId}`)).toEqual(deleted);
    expect(await request(LIMITED_KEY, "DELETE", `/webhooks/${ownWebhookId}`)).toEqual(deleted);

    expect(await documentIds()).toEqual([OTHER_DOCUMENT_ID]);
    expect((await request(TEAM_KEY, "GET", `/webhooks/${ownWebhookId}`)).status).toBe(404);
  });

  it("is told that a company it deletes doesn't exist, whether it reaches the whole team or one company", async () => {
    expect(await request(TEAM_KEY, "DELETE", "/companies/cmp_missing")).toEqual(notFound("Company"));
    expect(await request(LIMITED_KEY, "DELETE", "/companies/cmp_missing")).toEqual(notFound("Company"));
  });

  it("needs the whole team to create a company or delete every document", async () => {
    expect(await request(LIMITED_KEY, "POST", "/companies", {})).toEqual(outside("exchange.companies.write"));
    expect(await request(LIMITED_KEY, "DELETE", "/documents/all")).toEqual(outside("exchange.documents.delete"));
    expect(await documentIds()).toEqual([OTHER_DOCUMENT_ID, OWN_DOCUMENT_ID]);
  });

  it("reads a failed API request without its body, which can hold another company's document", async () => {
    await pool.query(
      `INSERT INTO api_requests (id, team_id, api_key_id, occurred_at, method, route, path, status, duration_ms, request_body, request_body_size)
       VALUES ('req_failed', $1, $2, now(), 'POST', '/api/v1/:companyId/send', $3, 400, 12, '{"document":{}}', 15)`,
      [TEAM_ID, TEAM_KEY, `/api/v1/${OTHER_COMPANY_ID}/send`]
    );
    const path = `/${TEAM_ID}/api-activity/req_failed`;
    expect((await request(LIMITED_KEY, "GET", path)).body.request).toMatchObject({ id: "req_failed", requestBody: null, requestBodySize: null });
    expect((await request(TEAM_KEY, "GET", path)).body.request).toMatchObject({ requestBody: '{"document":{}}', requestBodySize: 15 });
  });

  it("lists its own company only", async () => {
    const listed = await request(LIMITED_KEY, "GET", "/companies");
    expect(listed.body.companies.map((company: any) => company.id)).toEqual([COMPANY_ID]);
    const all = await request(TEAM_KEY, "GET", "/companies");
    expect(all.body.companies.map((company: any) => company.id).toSorted()).toEqual([COMPANY_ID, OTHER_COMPANY_ID].toSorted());
  });

  it("lists, counts and feeds the documents of its own company only", async () => {
    const ids = (result: any) => result.body.documents.map((document: any) => document.id);
    expect(ids(await request(LIMITED_KEY, "GET", "/documents"))).toEqual([OWN_DOCUMENT_ID]);
    expect(ids(await request(LIMITED_KEY, "GET", `/documents?companyId=${COMPANY_ID}`))).toEqual([OWN_DOCUMENT_ID]);
    expect(ids(await request(LIMITED_KEY, "GET", `/${TEAM_ID}/documents`))).toEqual([OWN_DOCUMENT_ID]);
    expect(ids(await request(LIMITED_KEY, "GET", `/${TEAM_ID}/documents/feed`))).toEqual([OWN_DOCUMENT_ID]);
    expect((await request(LIMITED_KEY, "GET", `/${TEAM_ID}/documents/count`)).body.count).toBe(1);
    expect(ids(await request(LIMITED_KEY, "GET", "/inbox"))).toEqual([OWN_DOCUMENT_ID]);
    expect((await request(LIMITED_KEY, "GET", `/${TEAM_ID}/overview/stats`)).body.stats.received).toBe(1);
    expect(ids(await request(TEAM_KEY, "GET", "/documents")).toSorted()).toEqual([OTHER_DOCUMENT_ID, OWN_DOCUMENT_ID]);
    expect((await request(TEAM_KEY, "GET", `/${TEAM_ID}/overview/stats`)).body.stats.received).toBe(2);
  });

  it("refuses a list that asks for the other company, rather than leaving it out", async () => {
    const refused = outside("exchange.documents.read");
    expect(await request(LIMITED_KEY, "GET", `/documents?companyId=${OTHER_COMPANY_ID}`)).toEqual(refused);
    expect(await request(LIMITED_KEY, "GET", `/documents?companyId=${COMPANY_ID}&companyId=${OTHER_COMPANY_ID}`)).toEqual(refused);
    expect(await request(LIMITED_KEY, "GET", `/${TEAM_ID}/documents?companyId=${OTHER_COMPANY_ID}`)).toEqual(refused);
    expect(await request(LIMITED_KEY, "GET", `/${TEAM_ID}/documents/feed?companyId=${OTHER_COMPANY_ID}`)).toEqual(refused);
    expect(await request(LIMITED_KEY, "GET", `/${TEAM_ID}/documents/count?companyId=${OTHER_COMPANY_ID}`)).toEqual(refused);
    expect(await request(LIMITED_KEY, "GET", `/inbox?companyId=${OTHER_COMPANY_ID}`)).toEqual(refused);
    expect(await request(LIMITED_KEY, "GET", `/${TEAM_ID}/overview/stats?companyId=${OTHER_COMPANY_ID}`)).toEqual(refused);
    expect(await request(LIMITED_KEY, "GET", `/webhooks?companyId=${OTHER_COMPANY_ID}`)).toEqual(outside("exchange.webhooks.read"));
  });

  it("sees nothing where only the other company has documents", async () => {
    await pool.query("DELETE FROM peppol_transmitted_documents WHERE id = $1", [OWN_DOCUMENT_ID]);
    expect((await request(LIMITED_KEY, "GET", "/documents")).body.documents).toEqual([]);
    expect((await request(LIMITED_KEY, "GET", "/inbox")).body.documents).toEqual([]);
    expect((await request(LIMITED_KEY, "GET", `/${TEAM_ID}/documents/count`)).body.count).toBe(0);
    expect((await request(LIMITED_KEY, "GET", `/${TEAM_ID}/overview/stats`)).body.stats.received).toBe(0);
    const range = {
      from: new Date(Date.now() - 86_400_000).toISOString(),
      outputType: "flat",
      to: new Date(Date.now() + 86_400_000).toISOString(),
    };
    expect(await request(LIMITED_KEY, "POST", "/documents/export", range)).toEqual({
      body: { errors: { root: ["No documents found in the specified date range"] }, success: false },
      status: 400,
    });
  });

  it("changes and exports nothing of the other company through the bulk routes", async () => {
    const both = { documentIds: [OWN_DOCUMENT_ID, OTHER_DOCUMENT_ID] };
    expect((await request(LIMITED_KEY, "DELETE", `/${TEAM_ID}/documents/bulk-delete`, both)).status).toBe(404);
    expect((await request(LIMITED_KEY, "DELETE", `/${TEAM_ID}/documents/bulk-delete`, { documentIds: [OTHER_DOCUMENT_ID] })).status).toBe(404);
    expect((await request(LIMITED_KEY, "POST", `/${TEAM_ID}/documents/bulk-mark-as-read`, both)).status).toBe(404);
    expect((await request(LIMITED_KEY, "POST", `/${TEAM_ID}/documents/bulk-export`, { ...both, outputType: "flat" })).status).toBe(404);
    expect((await request(LIMITED_KEY, "POST", `/${TEAM_ID}/documents/bulk-assign-label/unknown`, both)).status).toBe(404);
    expect(await documentIds()).toEqual([OTHER_DOCUMENT_ID, OWN_DOCUMENT_ID]);
    expect((await pool.query("SELECT id FROM peppol_transmitted_documents WHERE read_at IS NOT NULL")).rows).toEqual([]);

    expect((await request(LIMITED_KEY, "POST", `/${TEAM_ID}/documents/bulk-mark-as-read`, { documentIds: [OWN_DOCUMENT_ID] })).status).toBe(200);
    expect((await pool.query("SELECT id FROM peppol_transmitted_documents WHERE read_at IS NOT NULL")).rows).toEqual([{ id: OWN_DOCUMENT_ID }]);
    expect((await request(LIMITED_KEY, "DELETE", `/${TEAM_ID}/documents/bulk-delete`, { documentIds: [OWN_DOCUMENT_ID] })).status).toBe(200);
    expect(await documentIds()).toEqual([OTHER_DOCUMENT_ID]);
  });

  it("lists and sets up webhooks for its own company only", async () => {
    const listed = await request(LIMITED_KEY, "GET", "/webhooks");
    expect(listed.body.webhooks.map((webhook: any) => webhook.id)).toEqual([ownWebhookId]);
    expect((await request(TEAM_KEY, "GET", "/webhooks")).body.webhooks).toHaveLength(3);

    const refused = outside("exchange.webhooks.write");
    expect(await request(LIMITED_KEY, "POST", "/webhooks", { companyId: OTHER_COMPANY_ID, url: "https://example.com/new" })).toEqual(refused);
    // Without a company it would receive the events of every company of the team
    expect(await request(LIMITED_KEY, "POST", "/webhooks", { url: "https://example.com/new" })).toEqual(refused);
    expect((await request(LIMITED_KEY, "POST", "/webhooks", { companyId: COMPANY_ID, url: "https://example.com/new" })).status).toBe(200);

    // Nor does a change move its own webhook to the other company, or to all of them
    expect(await request(LIMITED_KEY, "PUT", `/webhooks/${ownWebhookId}`, { companyId: OTHER_COMPANY_ID, url: "https://example.com/own" })).toEqual(refused);
    expect(await request(LIMITED_KEY, "PUT", `/webhooks/${ownWebhookId}`, { url: "https://example.com/own" })).toEqual(refused);
    expect((await request(LIMITED_KEY, "PUT", `/webhooks/${ownWebhookId}`, { companyId: COMPANY_ID, url: "https://example.com/moved" })).status).toBe(200);
    expect(await request(LIMITED_KEY, "PUT", `/webhooks/${otherWebhookId}`, { companyId: COMPANY_ID, url: "https://example.com/taken" })).toEqual(
      notFound("Webhook")
    );
    expect((await request(TEAM_KEY, "GET", `/webhooks/${otherWebhookId}`)).body.webhook.companyId).toBe(OTHER_COMPANY_ID);
  });

  it("reaches nothing once its company is gone from its grants", async () => {
    const { removeResourceFromResourceScopes } = await import("@core/data/principal-permissions");
    await removeResourceFromResourceScopes({ id: COMPANY_ID, type: "exchange.company" });
    expect((await request(LIMITED_KEY, "GET", "/companies")).body.companies).toEqual([]);
    expect((await request(LIMITED_KEY, "GET", "/documents")).body.documents).toEqual([]);
    expect((await request(LIMITED_KEY, "GET", `/${TEAM_ID}/overview/stats`)).body.stats.received).toBe(0);
    expect(await request(LIMITED_KEY, "GET", `/documents/${OWN_DOCUMENT_ID}`)).toEqual(notFound("Document"));
    expect((await request(LIMITED_KEY, "GET", "/webhooks")).body.webhooks).toEqual([]);
  });

  it("gives every company permission a resource scope type, and no team permission one", async () => {
    const { getRegisteredPermissionsByScope } = await import("@core/lib/permissions");
    const limitable = getRegisteredPermissionsByScope("team")
      .filter((permission) => permission.resourceScopeType === "exchange.company")
      .map((permission) => permission.id.split(".")[1]);
    expect([...new Set(limitable)].toSorted()).toEqual([
      "companies",
      "document_types",
      "documents",
      "identifiers",
      "notification_email_addresses",
      "reporting",
      "webhooks",
    ]);
  });
});
