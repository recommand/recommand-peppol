import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { Hono } from "hono";
import { exportJWK, generateKeyPair } from "jose";
import type { Pool } from "pg";
import { loadMcpTools } from "../utils/mcp";
import { COMPANY_ID, TEAM_ID, connectTestDatabase, seedDocument, seedTeamAndCompany, testDatabaseUrl } from "./harness";

// The Exchange tools for an OAuth grant its user limited to one of the team's two companies at
// consent: every tool reads and changes that company's documents only, and so do the download
// links it hands out.

const BASE_URL = "https://recommand.example.com";
const OTHER_COMPANY_ID = "cmp_out_of_reach";
const PERMISSION_IDS = [
  "exchange.companies.read",
  "exchange.identifiers.read",
  "exchange.documents.read",
  "exchange.documents.mark_as_read",
  "exchange.documents.write",
  "exchange.documents.send",
  "exchange.labels.read",
];

let pool: Pool;
let app: Hono;
let limited: string;
let wholeTeam: string;
let limitedGrantId: string;

const send = async (method: string, params: Record<string, unknown>, as: string) => {
  const response = await app.request("/mcp", {
    body: JSON.stringify({ id: 1, jsonrpc: "2.0", method, params }),
    headers: {
      Accept: "application/json, text/event-stream",
      Authorization: as,
      "Content-Type": "application/json",
      "MCP-Protocol-Version": "2025-06-18",
    },
    method: "POST",
  });
  expect(response.status).toBe(200);
  const text = await response.text();
  const body = text.startsWith("{") ? text : text.split("\n").find((line) => line.startsWith("data: "))!.slice(6);

  return JSON.parse(body);
};

const callTool = async (name: string, args: Record<string, unknown> = {}, as = limited) =>
  (await send("tools/call", { arguments: args, name }, as)).result as { isError?: boolean; structuredContent: Record<string, any> };

const ids = (items: { id: string }[]) => items.map(({ id }) => id).toSorted();

const readAt = async (documentId: string) =>
  (await pool.query(`SELECT read_at FROM peppol_transmitted_documents WHERE id = $1`, [documentId])).rows[0].read_at;

const labelled = async () =>
  (await pool.query(`SELECT transmitted_document_id FROM peppol_transmitted_document_labels ORDER BY transmitted_document_id`)).rows.map(
    (row) => row.transmitted_document_id
  );

describe.skipIf(!testDatabaseUrl)("the Exchange MCP tools for a grant limited to one company", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    process.env.JWT_SECRET ??= "mcp-tools-test-secret";
    process.env.BASE_URL ??= BASE_URL;
    process.env.SIGNING_KEYS = JSON.stringify({
      keys: [await exportJWK((await generateKeyPair("RS256", { extractable: true })).privateKey)],
    });

    await seedTeamAndCompany(pool);
    await pool.query(
      `INSERT INTO peppol_companies (id, team_id, name, address, postal_code, city, country, access_point_provider, smp_provider)
       VALUES ($1, $2, 'Second BV', 'Kouter 1', '9000', 'Gent', 'BE', 'recommand-ap1', 'recommand-smp1')`,
      [OTHER_COMPANY_ID, TEAM_ID]
    );
    await pool.query(`INSERT INTO users (id, email, password_hash) VALUES ('usr_member', 'member@example.com', 'unused')`);
    await pool.query(`INSERT INTO team_members (team_id, user_id) VALUES ($1, 'usr_member')`, [TEAM_ID]);
    for (const permissionId of PERMISSION_IDS) {
      await pool.query(`INSERT INTO user_permissions (user_id, team_id, permission_id) VALUES ('usr_member', $1, $2)`, [TEAM_ID, permissionId]);
    }
    await pool.query(`INSERT INTO oauth_clients (id, kind, grant_types, redirect_uris, token_endpoint_auth_method) VALUES
      ('dcr_app', 'dynamic', '{authorization_code}', '{https://app.example.com/callback}', 'none'),
      ('dcr_other_app', 'dynamic', '{authorization_code}', '{https://other.example.com/callback}', 'none')`);
    await pool.query(`INSERT INTO peppol_labels (id, team_id, name, color_hex) VALUES ('lbl_paid', $1, 'Paid', '#00aa00')`, [TEAM_ID]);

    await seedDocument(pool, { direction: "incoming", id: "doc_own" });
    await seedDocument(pool, { direction: "incoming", id: "doc_other" });
    await pool.query(`UPDATE peppol_transmitted_documents SET company_id = $1 WHERE id = 'doc_other'`, [OTHER_COMPANY_ID]);
    await pool.query(`UPDATE peppol_transmitted_documents SET parsed = '{"invoiceNumber":"INV-1"}', xml = '<Invoice/>', xml_location = 'db'`);

    await import("../../lib/permissions");
    (await import("../../lib/event-types")).registerPeppolEventTypes();
    await loadMcpTools();
    const { findClient } = await import("@core/data/oauth-clients");
    const { createGrant } = await import("@core/data/oauth-grants");
    const { issueTokens } = await import("@core/data/oauth-tokens");
    const authorize = async (clientId: string, companyIds?: string[]) => {
      const { grant } = await createGrant({
        client: (await findClient(clientId))!,
        permissionIds: PERMISSION_IDS,
        resourceScopes: companyIds ? [{ resourceIds: companyIds, resourceType: "exchange.company", teamId: TEAM_ID }] : [],
        teamIds: [TEAM_ID],
        userId: "usr_member",
      });
      const { accessToken } = (await issueTokens({ grantId: grant.id, resources: [`${BASE_URL}/mcp`], withRefreshToken: false }))!;

      return { authorization: `Bearer ${accessToken}`, grantId: grant.id };
    };
    ({ authorization: limited, grantId: limitedGrantId } = await authorize("dcr_app", [COMPANY_ID]));
    ({ authorization: wholeTeam } = await authorize("dcr_other_app"));

    const { default: mcp } = await import("@core/api/mcp");
    const { default: peppol } = await import("@peppol/index");
    app = new Hono();
    app.route("/", mcp as never);
    app.route("/api", peppol as never);
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  it("limits the permissions about companies and what belongs to them, and leaves the team's labels whole", async () => {
    const { rows } = await pool.query(
      `SELECT permission_id, resource_scope_access FROM principal_permissions WHERE principal_id = $1 ORDER BY permission_id`,
      [limitedGrantId]
    );
    expect(Object.fromEntries(rows.map((row) => [row.permission_id, row.resource_scope_access]))).toEqual({
      "exchange.companies.read": "selected",
      "exchange.documents.mark_as_read": "selected",
      "exchange.documents.read": "selected",
      "exchange.documents.send": "selected",
      "exchange.documents.write": "selected",
      "exchange.identifiers.read": "selected",
      "exchange.labels.read": "all",
    });
  });

  it("lists every tool, as each narrows itself to the company", async () => {
    const names = async (as: string) => (await send("tools/list", {}, as)).result.tools.map((tool: { name: string }) => tool.name);
    expect(await names(limited)).toEqual(await names(wholeTeam));
    expect(await names(limited)).toEqual(expect.arrayContaining(["list_companies", "search_documents", "prepare_send", "download_document", "add_label"]));
  });

  it("lists only the company it reaches", async () => {
    expect(ids((await callTool("list_companies")).structuredContent.companies)).toEqual([COMPANY_ID]);
    expect(ids((await callTool("list_companies", {}, wholeTeam)).structuredContent.companies)).toEqual([COMPANY_ID, OTHER_COMPANY_ID].toSorted());
  });

  it("searches only that company's documents, and refuses a search of the other", async () => {
    const found = (await callTool("search_documents")).structuredContent;
    expect(ids(found.documents)).toEqual(["doc_own"]);
    expect(found.pagination.total).toBe(1);
    expect(ids((await callTool("search_documents", { companyId: COMPANY_ID })).structuredContent.documents)).toEqual(["doc_own"]);
    expect(await callTool("search_documents", { companyId: OTHER_COMPANY_ID })).toMatchObject({
      isError: true,
      structuredContent: { code: "outside_resource_scope" },
    });
    expect(ids((await callTool("search_documents", {}, wholeTeam)).structuredContent.documents)).toEqual(["doc_other", "doc_own"]);
  });

  it("reads and downloads only that company's documents, and is told the other's don't exist", async () => {
    expect((await callTool("get_document", { documentId: "doc_own" })).isError).toBeFalsy();
    for (const tool of ["get_document", "download_document"]) {
      const refused = await callTool(tool, { documentId: "doc_other", format: "xml" });
      expect(refused).toMatchObject({ isError: true, structuredContent: { code: "not_found" } });
      // Word for word what a document that doesn't exist answers, so a call can't tell the two apart
      const missing = await callTool(tool, { documentId: "doc_missing", format: "xml" });
      expect(refused.structuredContent.message.replace("doc_other", "doc_missing")).toBe(missing.structuredContent.message);
      expect((await callTool(tool, { documentId: "doc_other", format: "xml" }, wholeTeam)).isError).toBeFalsy();
    }
    await pool.query(`DELETE FROM peppol_document_download_links`);
    expect(Number((await pool.query(`SELECT count(*) FROM peppol_document_download_links`)).rows[0].count)).toBe(0);
  });

  it("marks and labels none of the documents when one is the other company's", async () => {
    for (const [tool, args] of [
      ["mark_documents_read", { documentIds: ["doc_own", "doc_other"] }],
      ["add_label", { documentIds: ["doc_own", "doc_other"], labelId: "lbl_paid" }],
    ] as const) {
      expect(await callTool(tool, args)).toMatchObject({ isError: true, structuredContent: { code: "not_found" } });
    }
    expect(await readAt("doc_own")).toBeNull();
    expect(await labelled()).toEqual([]);

    expect((await callTool("mark_documents_read", { documentIds: ["doc_own"] })).isError).toBeFalsy();
    expect((await callTool("add_label", { documentIds: ["doc_own"], labelId: "lbl_paid" })).isError).toBeFalsy();
    expect(await readAt("doc_own")).not.toBeNull();
    expect(await labelled()).toEqual(["doc_own"]);

    // A label on the other company's document stays where it is
    await pool.query(`INSERT INTO peppol_transmitted_document_labels (transmitted_document_id, label_id) VALUES ('doc_other', 'lbl_paid')`);
    expect(await callTool("remove_label", { documentIds: ["doc_other"], labelId: "lbl_paid" })).toMatchObject({
      isError: true,
      structuredContent: { code: "not_found" },
    });
    expect(await labelled()).toEqual(["doc_other", "doc_own"]);
  });

  it("prepares nothing to send from the other company, as from one that doesn't exist", async () => {
    const prepare = (companyId: string) =>
      callTool("prepare_send", { companyId, document: { invoiceNumber: "INV-2" }, documentType: "invoice", recipient: "0208:0123456749" });
    const result = await prepare(OTHER_COMPANY_ID);
    expect(result).toMatchObject({ isError: true, structuredContent: { code: "not_found" } });
    expect(result.structuredContent.message.replace(OTHER_COMPANY_ID, "cmp_missing")).toBe((await prepare("cmp_missing")).structuredContent.message);
    expect(Number((await pool.query(`SELECT count(*) FROM peppol_prepared_sends`)).rows[0].count)).toBe(0);
  });

  it("refuses a download link once the grant no longer reaches the document's company", async () => {
    const { url } = (await callTool("download_document", { documentId: "doc_own", format: "xml" })).structuredContent;
    const open = () => app.request((url as string).slice(BASE_URL.length));
    expect((await open()).status).toBe(200);

    // The company leaves the grant's reach, as it does when it is deleted: the grant then reaches nothing, not the team
    const { removeResourceFromResourceScopes } = await import("@core/data/principal-permissions");
    await removeResourceFromResourceScopes({ id: COMPANY_ID, type: "exchange.company" });
    expect((await open()).status).toBe(403);
    expect((await callTool("search_documents")).structuredContent).toMatchObject({ documents: [], pagination: { total: 0 } });
    expect((await callTool("list_companies")).structuredContent.companies).toEqual([]);
    expect(await callTool("get_document", { documentId: "doc_own" })).toMatchObject({
      isError: true,
      structuredContent: { code: "not_found" },
    });
  });
});
