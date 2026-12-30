import { afterAll, beforeAll, describe, expect, it, mock, setSystemTime, spyOn } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { Hono } from "hono";
import { exportJWK, generateKeyPair } from "jose";
import type { Pool } from "pg";
import { loadMcpTools } from "../utils/mcp";
import { TEAM_ID, connectTestDatabase, seedDocument, seedTeamAndCompany, testDatabaseUrl } from "./harness";

// The tools that hand out a document's files and change how it's filed, as an MCP client reaches
// them, and the download links they hand out, as the user's browser opens them.

const BASE_URL = "https://recommand.example.com";
const XML = `<?xml version="1.0" encoding="UTF-8"?><Invoice><cbc:ID>INV-XML</cbc:ID></Invoice>`;

let pool: Pool;
let app: Hono;
let authorization: string;
let readOnlyAuthorization: string;
let authorize: (permissionIds: string[]) => Promise<string>;

const send = async (method: string, params: Record<string, unknown> = {}, as = authorization) => {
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

const callTool = async (name: string, args: Record<string, unknown> = {}, as = authorization) =>
  (await send("tools/call", { arguments: args, name }, as)).result as { isError?: boolean; structuredContent: Record<string, any> };

/** Opens a download link without any credential, as a browser does. */
const open = (url: string) => {
  expect(url.startsWith(`${BASE_URL}/api/peppol/mcp/downloads/`)).toBe(true);

  return app.request(url.slice(BASE_URL.length));
};

const readAt = async (documentId: string) =>
  (await pool.query(`SELECT read_at FROM peppol_transmitted_documents WHERE id = $1`, [documentId])).rows[0].read_at;

const labelIds = async (documentId: string) =>
  (
    await pool.query(`SELECT label_id FROM peppol_transmitted_document_labels WHERE transmitted_document_id = $1 ORDER BY label_id`, [
      documentId,
    ])
  ).rows.map(({ label_id }) => label_id);

describe.skipIf(!testDatabaseUrl)("the MCP tools for a document's files, read status and labels", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    process.env.JWT_SECRET ??= "mcp-tools-test-secret";
    process.env.BASE_URL ??= BASE_URL;
    process.env.SIGNING_KEYS = JSON.stringify({
      keys: [await exportJWK((await generateKeyPair("RS256", { extractable: true })).privateKey)],
    });

    await seedTeamAndCompany(pool);
    await pool.query(`INSERT INTO users (id, email, password_hash) VALUES ('usr_member', 'member@example.com', 'unused')`);
    await pool.query(`INSERT INTO team_members (team_id, user_id) VALUES ($1, 'usr_member')`, [TEAM_ID]);
    await pool.query(
      `INSERT INTO user_permissions (user_id, team_id, permission_id) VALUES
        ('usr_member', $1, 'exchange.documents.read'), ('usr_member', $1, 'exchange.documents.mark_as_read'),
        ('usr_member', $1, 'exchange.documents.write'), ('usr_member', $1, 'exchange.labels.read')`,
      [TEAM_ID]
    );
    await pool.query(`INSERT INTO teams (id, name) VALUES ('team_other', 'Other team')`);
    await pool.query(`INSERT INTO peppol_labels (id, team_id, name, color_hex) VALUES
      ('lbl_paid', $1, 'Paid', '#00aa00'), ('lbl_disputed', $1, 'Disputed', '#aa0000'), ('lbl_other', 'team_other', 'Other', '#000000')`, [
      TEAM_ID,
    ]);

    await seedDocument(pool, { direction: "incoming", id: "doc_xml" });
    await pool.query(`UPDATE peppol_transmitted_documents SET attachments_location = 'db', parsed = $1, xml = $2, xml_location = 'db' WHERE id = 'doc_xml'`, [
      JSON.stringify({
        attachments: [{ description: "General terms", embeddedDocument: "JVBERi0=", filename: "terms.pdf", mimeCode: "application/pdf" }],
        invoiceNumber: "INV-XML",
      }),
      XML,
    ]);
    await seedDocument(pool, { direction: "incoming", id: "doc_plain" });
    await pool.query(`UPDATE peppol_transmitted_documents SET parsed = $1 WHERE id = 'doc_plain'`, [
      JSON.stringify({ invoiceNumber: "INV-PLAIN" }),
    ]);

    await import("../../lib/permissions");
    (await import("../../lib/event-types")).registerPeppolEventTypes();
    await loadMcpTools();
    const { findClient } = await import("@core/data/oauth-clients");
    const { createGrant } = await import("@core/data/oauth-grants");
    const { issueTokens } = await import("@core/data/oauth-tokens");
    // Each grant goes to an app of its own, since consenting again to an app replaces what it was granted before
    authorize = async (permissionIds: string[]) => {
      const clientId = `dcr_${crypto.randomUUID()}`;
      await pool.query(
        `INSERT INTO oauth_clients (id, kind, grant_types, redirect_uris, token_endpoint_auth_method) VALUES
          ($1, 'dynamic', '{authorization_code}', '{https://app.example.com/callback}', 'none')`,
        [clientId]
      );
      const { grant } = await createGrant({ client: (await findClient(clientId))!, permissionIds, teamIds: [TEAM_ID], userId: "usr_member" });
      const { accessToken } = (await issueTokens({
        grantId: grant.id,
        resources: [`${BASE_URL}/mcp`],
        withRefreshToken: false,
      }))!;

      return `Bearer ${accessToken}`;
    };
    authorization = await authorize([
      "exchange.documents.read",
      "exchange.documents.mark_as_read",
      "exchange.documents.write",
      "exchange.labels.read",
    ]);
    readOnlyAuthorization = await authorize(["exchange.documents.read"]);

    const { default: mcp } = await import("@core/api/mcp");
    const { default: peppol } = await import("@peppol/index");
    app = new Hono();
    app.route("/", mcp as never);
    app.route("/api", peppol as never);
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  it("lists the tools that change documents only for a credential that may change them", async () => {
    const all = (await send("tools/list")).result.tools.map((tool: { name: string }) => tool.name);
    expect(all).toEqual(expect.arrayContaining(["download_document", "mark_documents_read", "list_labels", "add_label", "remove_label"]));

    const readOnly = (await send("tools/list", {}, readOnlyAuthorization)).result.tools.map((tool: { name: string }) => tool.name);
    expect(readOnly).toContain("download_document");
    for (const name of ["mark_documents_read", "list_labels", "add_label", "remove_label"]) {
      expect(readOnly).not.toContain(name);
    }

    expect(await callTool("mark_documents_read", { documentIds: ["doc_xml"] }, readOnlyAuthorization)).toMatchObject({
      isError: true,
      structuredContent: { code: "insufficient_permission" },
    });
  });

  it("hands over a link that downloads a document's XML", async () => {
    const { structuredContent } = await callTool("download_document", { documentId: "doc_xml", format: "xml" });
    expect(structuredContent).not.toHaveProperty("contents");
    expect(structuredContent).toMatchObject({
      documentId: "doc_xml",
      filename: "doc_xml.xml",
      format: "xml",
      mimeType: "application/xml",
    });

    const response = await open(structuredContent.url);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/xml");
    expect(response.headers.get("content-disposition")).toBe(`attachment; filename="doc_xml.xml"`);
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await response.text()).toBe(XML);

    const v1Response = await app.request(structuredContent.url.slice(BASE_URL.length).replace("/api/peppol/", "/api/v1/"));
    expect(v1Response.status).toBe(200);
    expect(await v1Response.text()).toBe(XML);
  });

  it("downloads a document's JSON with its attachments, without where its payloads are stored", async () => {
    const { structuredContent } = await callTool("download_document", { documentId: "doc_xml", format: "json" });
    expect(structuredContent).not.toHaveProperty("attachments");
    const downloaded = await (await open(structuredContent.url)).json();
    expect(downloaded).toMatchObject({ id: "doc_xml", parsed: { invoiceNumber: "INV-XML" } });
    expect(downloaded.parsed.attachments[0].embeddedDocument).toBe("JVBERi0=");
    expect(downloaded).not.toHaveProperty("xml");
    expect(downloaded).not.toHaveProperty("s3KeyPrefix");
  });

  it("says when a document has no XML or can't be rendered", async () => {
    expect(await callTool("download_document", { documentId: "doc_plain", format: "xml" })).toMatchObject({
      isError: true,
      structuredContent: { code: "not_available" },
    });

    await seedDocument(pool, { id: "doc_unknown" });
    await pool.query(`UPDATE peppol_transmitted_documents SET type = 'unknown' WHERE id = 'doc_unknown'`);
    expect(await callTool("download_document", { documentId: "doc_unknown", format: "pdf" })).toMatchObject({
      isError: true,
      structuredContent: { code: "not_renderable" },
    });
  });

  it("renders a PDF and a package only once the link is opened", async () => {
    const render = spyOn(globalThis, "fetch").mockImplementation((async () => new Response(new Uint8Array([37, 80, 68, 70]))) as never);
    try {
      const pdf = await callTool("download_document", { documentId: "doc_plain", format: "pdf" });
      const zip = await callTool("download_document", { documentId: "doc_xml", format: "package" });
      expect(render).not.toHaveBeenCalled();
      expect(pdf.structuredContent).not.toHaveProperty("contents");
      expect(pdf.structuredContent).not.toHaveProperty("pdfMatch");
      expect(pdf.structuredContent.pdfSource).toBe("rendered");

      const pdfResponse = await open(pdf.structuredContent.url);
      expect(pdfResponse.headers.get("content-type")).toBe("application/pdf");
      expect(new Uint8Array(await pdfResponse.arrayBuffer())).toEqual(new Uint8Array([37, 80, 68, 70]));

      const zipResponse = await open(zip.structuredContent.url);
      expect(zipResponse.headers.get("content-type")).toBe("application/zip");
      const JSZip = (await import("jszip")).default;
      const files = Object.keys((await JSZip.loadAsync(await zipResponse.arrayBuffer())).files).toSorted();
      expect(files).toEqual(["auto-generated.pdf", "document.json", "document.xml", "terms.pdf"]);
    } finally {
      render.mockRestore();
    }
  });

  it("hands over the only attached PDF even when it's described as something else, and lists the attachments", async () => {
    const render = spyOn(globalThis, "fetch");
    try {
      const { structuredContent } = await callTool("download_document", { documentId: "doc_xml", format: "pdf" });
      expect(structuredContent).toMatchObject({
        attachment: 0,
        attachments: [{ description: "General terms", filename: "terms.pdf", index: 0, mimeType: "application/pdf" }],
        filename: "doc_xml.pdf",
        mimeType: "application/pdf",
        pdfMatch: "only",
        pdfSource: "attachment",
      });
      expect(structuredContent.attachments[0]).not.toHaveProperty("embeddedDocument");

      const response = await open(structuredContent.url);
      expect(response.headers.get("content-type")).toBe("application/pdf");
      expect(Buffer.from(await response.arrayBuffer()).toString()).toBe("%PDF-");
      expect(render).not.toHaveBeenCalled();
    } finally {
      render.mockRestore();
    }
  });

  it("hands over the only attached PDF when it has no description", async () => {
    const render = spyOn(globalThis, "fetch");
    try {
      await seedDocument(pool, { id: "doc_lone" });
      await pool.query(`UPDATE peppol_transmitted_documents SET attachments_location = 'db', parsed = $1 WHERE id = 'doc_lone'`, [
        JSON.stringify({
          attachments: [{ embeddedDocument: "JVBERi0=", filename: "scan.pdf", id: "SCAN", mimeCode: "application/pdf" }],
          invoiceNumber: "INV-LONE",
        }),
      ]);

      const { structuredContent } = await callTool("download_document", { documentId: "doc_lone", format: "pdf" });
      expect(structuredContent).toMatchObject({ attachment: 0, pdfMatch: "only", pdfSource: "attachment" });
      expect(Buffer.from(await (await open(structuredContent.url)).arrayBuffer()).toString()).toBe("%PDF-");
      expect(render).not.toHaveBeenCalled();
    } finally {
      render.mockRestore();
    }
  });

  it("picks the attached PDF named after the document number among several, and the first when none is", async () => {
    const render = spyOn(globalThis, "fetch");
    try {
      const attachments = [
        { embeddedDocument: "aGk=", filename: "notes.txt", id: "NOTES", mimeCode: "text/plain" },
        { filename: "linked.pdf", id: "LINKED", mimeCode: "application/pdf", url: "https://example.com/linked.pdf" },
        { embeddedDocument: "JVBERi0xLjY=", filename: "Timesheet INV-2026-17.pdf", id: "TIMESHEET", mimeCode: "application/pdf" },
        { description: "General terms", embeddedDocument: "JVBERi0=", filename: "terms.pdf", id: "TERMS", mimeCode: "application/pdf" },
        { embeddedDocument: "JVBERi0xLjc=", filename: "INV-2026-17.pdf", id: "ATT-2", mimeCode: "APPLICATION/PDF" },
      ];
      await seedDocument(pool, { id: "doc_attached" });
      await pool.query(`UPDATE peppol_transmitted_documents SET attachments_location = 'db', parsed = $1 WHERE id = 'doc_attached'`, [
        JSON.stringify({ attachments, invoiceNumber: "INV-2026-17" }),
      ]);

      const named = (await callTool("download_document", { documentId: "doc_attached", format: "pdf" })).structuredContent;
      expect(named).toMatchObject({ attachment: 4, pdfMatch: "named", pdfSource: "attachment" });
      expect(named.attachments.map(({ index }: { index: number }) => index)).toEqual([0, 2, 3, 4]);
      expect(Buffer.from(await (await open(named.url)).arrayBuffer()).toString()).toBe("%PDF-1.7");

      // `INV-2026-1` is part of a longer number in both file names, so neither PDF is named after this document
      await pool.query(`UPDATE peppol_transmitted_documents SET parsed = $1 WHERE id = 'doc_attached'`, [
        JSON.stringify({ attachments, invoiceNumber: "INV-2026-1" }),
      ]);
      const first = (await callTool("download_document", { documentId: "doc_attached", format: "pdf" })).structuredContent;
      expect(first).toMatchObject({
        attachment: 2,
        attachments: [{ index: 0 }, { index: 2 }, { index: 3 }, { index: 4 }],
        pdfMatch: "first",
        pdfSource: "attachment",
      });
      expect(Buffer.from(await (await open(first.url)).arrayBuffer()).toString()).toBe("%PDF-1.6");
      expect(render).not.toHaveBeenCalled();
    } finally {
      render.mockRestore();
    }
  });

  it("downloads any attachment by its index, under its own name, and refuses one it doesn't have", async () => {
    await seedDocument(pool, { id: "doc_csv" });
    await pool.query(`UPDATE peppol_transmitted_documents SET attachments_location = 'db', parsed = $1 WHERE id = 'doc_csv'`, [
      JSON.stringify({
        attachments: [
          { embeddedDocument: "JVBERi0=", filename: "INV-CSV.pdf", id: "INV-CSV", mimeCode: "application/pdf" },
          { embeddedDocument: Buffer.from("line,amount\n1,10\n").toString("base64"), filename: "timesheet ü.csv", id: "TS", mimeCode: "text/csv" },
          { embeddedDocument: "PGgxPmhpPC9oMT4=", filename: "page.html", id: "HTML", mimeCode: "text/html" },
          { filename: "linked.pdf", id: "LINKED", mimeCode: "application/pdf", url: "https://example.com/linked.pdf" },
        ],
        invoiceNumber: "INV-CSV",
      }),
    ]);

    const csv = (await callTool("download_document", { attachment: 1, documentId: "doc_csv", format: "attachment" })).structuredContent;
    expect(csv).toMatchObject({ attachment: 1, filename: "timesheet ü.csv", format: "attachment", mimeType: "text/csv" });
    const response = await open(csv.url);
    expect(response.headers.get("content-type")).toBe("text/csv");
    expect(response.headers.get("content-disposition")).toBe(`attachment; filename="timesheet _.csv"; filename*=UTF-8''timesheet%20%C3%BC.csv`);
    expect(await response.text()).toBe("line,amount\n1,10\n");

    // A type Peppol doesn't allow for attachments is served as plain bytes, not as the sender labelled it
    const html = (await callTool("download_document", { attachment: 2, documentId: "doc_csv", format: "attachment" })).structuredContent;
    expect((await open(html.url)).headers.get("content-type")).toBe("application/octet-stream");

    const unknown = await Promise.all(
      [3, 4].map((attachment) => callTool("download_document", { attachment, documentId: "doc_csv", format: "attachment" }))
    );
    expect(unknown).toMatchObject([
      { isError: true, structuredContent: { code: "not_found" } },
      { isError: true, structuredContent: { code: "not_found" } },
    ]);

    const mismatched = await Promise.all(
      [{ format: "attachment" }, { attachment: 0, format: "pdf" }].map((input) => callTool("download_document", { documentId: "doc_csv", ...input }))
    );
    expect(mismatched).toMatchObject([
      { isError: true, structuredContent: { code: "invalid_input" } },
      { isError: true, structuredContent: { code: "invalid_input" } },
    ]);
  });

  it("lists the first attachments, shortened and without control characters, when a document has many, so the result keeps its link", async () => {
    await seedDocument(pool, { id: "doc_many" });
    await pool.query(`UPDATE peppol_transmitted_documents SET attachments_location = 'db', parsed = $1 WHERE id = 'doc_many'`, [
      JSON.stringify({
        attachments: Array.from({ length: 300 }, (_, index) => ({
          description: `${"\u0007".repeat(1_000)}${"x".repeat(1_000)}`,
          embeddedDocument: "aGk=",
          filename: `${"y".repeat(1_000)}-${index}.txt`,
          id: `ATT-${index}`,
          mimeCode: "text/plain",
        })),
        invoiceNumber: "INV-MANY",
      }),
    ]);

    const { structuredContent } = await callTool("download_document", { attachment: 0, documentId: "doc_many", format: "attachment" });
    expect(structuredContent.url).toStartWith(`${BASE_URL}/api/peppol/mcp/downloads/`);
    expect(structuredContent.attachmentCount).toBe(300);
    expect(structuredContent.attachments).toHaveLength(20);
    expect(structuredContent.attachments[19]).toMatchObject({ id: "ATT-19", index: 19 });
    expect(structuredContent.attachments[0].description).toBe(`${"x".repeat(199)}…`);
    expect(structuredContent.attachments[0].filename).toHaveLength(200);
  });

  it("records who was handed a link, and when it was opened", async () => {
    await pool.query(`DELETE FROM audit_events`);
    const { structuredContent } = await callTool("download_document", { documentId: "doc_xml", format: "xml" });
    await open(structuredContent.url);

    const [{ id: linkId }] = (await pool.query(`SELECT id FROM peppol_document_download_links ORDER BY created_at DESC LIMIT 1`)).rows;
    const { rows } = await pool.query(
      `SELECT action, actor_user_id, metadata, object_id, object_type, team_id FROM audit_events ORDER BY occurred_at`
    );
    expect(rows).toEqual([
      {
        action: "create",
        actor_user_id: "usr_member",
        metadata: expect.objectContaining({ documentId: "doc_xml", format: "xml" }),
        object_id: linkId,
        object_type: "peppol.document_download_link",
        team_id: TEAM_ID,
      },
      {
        action: "download",
        actor_user_id: null,
        metadata: expect.objectContaining({ format: "xml", linkId }),
        object_id: "doc_xml",
        object_type: "peppol.document",
        team_id: TEAM_ID,
      },
    ]);
  });

  it("keeps only a hash of a link's token, and leaves the token out of the audit log", async () => {
    const { structuredContent } = await callTool("download_document", { documentId: "doc_xml", format: "xml" });
    const token = structuredContent.url.split("/").at(-1);
    expect(token).toMatch(/^dlt_[\w-]{43}$/);
    expect((await open(structuredContent.url)).status).toBe(200);

    const { rows } = await pool.query(`SELECT token_hash FROM peppol_document_download_links`);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.map(({ token_hash }) => token_hash)).not.toContain(token);
    expect(rows.some(({ token_hash }) => token_hash.includes(token.slice(4)))).toBe(false);

    const audited = await pool.query(`SELECT metadata FROM audit_events WHERE action = 'download' ORDER BY occurred_at DESC LIMIT 1`);
    expect(audited.rows[0].metadata.path).toBe("/api/peppol/mcp/downloads/:token");
    expect((await pool.query(`SELECT count(*)::int AS count FROM audit_events WHERE metadata::text LIKE $1`, [`%${token.slice(4)}%`])).rows[0].count).toBe(0);
  });

  it("refuses a link that was made up or altered, has expired, or whose document is gone", async () => {
    const { DOWNLOAD_LINK_PATH } = await import("@peppol/data/document-download-links");
    const { structuredContent } = await callTool("download_document", { documentId: "doc_xml", format: "xml" });
    const token: string = structuredContent.url.split("/").at(-1);
    const at = (token: string) => `${BASE_URL}/api${DOWNLOAD_LINK_PATH}/${token}`;

    for (const madeUp of [`${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`, `dlt_${"A".repeat(43)}`, token.slice(4), "x"]) {
      expect((await open(at(madeUp))).status).toBe(404);
    }

    await pool.query(`UPDATE peppol_document_download_links SET expires_at = now() - interval '1 second'`);
    const expired = await open(structuredContent.url);
    expect(expired.status).toBe(410);
    expect(await expired.text()).toContain("expired");

    await seedDocument(pool, { id: "doc_gone" });
    const gone = await callTool("download_document", { documentId: "doc_gone", format: "json" });
    await pool.query(`DELETE FROM peppol_transmitted_documents WHERE id = 'doc_gone'`);
    expect((await open(gone.structuredContent.url)).status).toBe(404);
  });

  it("refuses a link once the OAuth grant that made it is revoked or no longer holds the permission", async () => {
    // A link made with a grant of its own, and that grant
    const linkWithGrant = async () => {
      const { url } = (await callTool("download_document", { documentId: "doc_xml", format: "xml" }, await authorize(["exchange.documents.read"])))
        .structuredContent;
      const { rows } = await pool.query(`SELECT grant_id FROM peppol_document_download_links ORDER BY created_at DESC LIMIT 1`);

      return { grantId: rows[0].grant_id as string, url: url as string };
    };

    const narrowed = await linkWithGrant();
    expect((await open(narrowed.url)).status).toBe(200);
    await pool.query(`DELETE FROM principal_permissions WHERE principal_id = $1 AND permission_id = 'exchange.documents.read'`, [narrowed.grantId]);
    const refused = await open(narrowed.url);
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain("withdrawn");

    const revoked = await linkWithGrant();
    expect((await open(revoked.url)).status).toBe(200);
    const { deleteGrant } = await import("@core/data/oauth-grants");
    expect(await deleteGrant(revoked.grantId)).toBe(true);
    expect((await open(revoked.url)).status).toBe(404);
  });

  it("refuses a link once its user loses the permission or leaves the team", async () => {
    const { structuredContent } = await callTool("download_document", { documentId: "doc_xml", format: "xml" });

    await pool.query(`DELETE FROM user_permissions WHERE user_id = 'usr_member' AND permission_id = 'exchange.documents.read'`);
    try {
      expect((await open(structuredContent.url)).status).toBe(403);
    } finally {
      await pool.query(`INSERT INTO user_permissions (user_id, team_id, permission_id) VALUES ('usr_member', $1, 'exchange.documents.read')`, [
        TEAM_ID,
      ]);
    }

    expect((await open(structuredContent.url)).status).toBe(200);

    await pool.query(`DELETE FROM team_members WHERE user_id = 'usr_member'`);
    try {
      expect((await open(structuredContent.url)).status).toBe(403);
    } finally {
      await pool.query(`INSERT INTO team_members (team_id, user_id) VALUES ($1, 'usr_member')`, [TEAM_ID]);
    }
  });

  it("refuses an app's link while its user lacks the two-factor authentication the team requires", async () => {
    const { structuredContent } = await callTool("download_document", { documentId: "doc_xml", format: "xml" });
    await pool.query(`UPDATE teams SET require_two_factor = true WHERE id = $1`, [TEAM_ID]);
    try {
      expect((await open(structuredContent.url)).status).toBe(403);
      await pool.query(
        `INSERT INTO totp_authenticators (id, user_id, name, secret_encrypted, last_used_step) VALUES ('totp_member', 'usr_member', 'Phone', 'x', 1)`
      );
      expect((await open(structuredContent.url)).status).toBe(200);
    } finally {
      await pool.query(`DELETE FROM totp_authenticators WHERE id = 'totp_member'`);
      await pool.query(`UPDATE teams SET require_two_factor = false WHERE id = $1`, [TEAM_ID]);
    }
  });

  it("opens a link made with a token of a team's signed assertion only for that team, for an admin too", async () => {
    const { CLIENT_ASSERTION_KEY_NAME } = await import("@core/lib/oauth/client-assertion-key");
    const { holdsDownloadLinkAccess } = await import("@peppol/data/document-download-links");
    await pool.query(`INSERT INTO teams (id, name) VALUES ('team_elsewhere', 'Elsewhere')`);
    await pool.query(`UPDATE users SET is_admin = true WHERE id = 'usr_member'`);
    await pool.query(
      `INSERT INTO api_keys (id, name, team_id, type, user_id, secret_hash) VALUES
        ('key_assertion', $2, $1, 'jwt', 'usr_member', ''), ('key_own', 'Own', $1, 'jwt', 'usr_member', '')`,
      [TEAM_ID, CLIENT_ASSERTION_KEY_NAME]
    );
    await pool.query(
      `INSERT INTO principal_permissions (principal_type, principal_id, team_id, permission_id)
        SELECT 'api_key', id, $1, 'exchange.documents.read' FROM api_keys WHERE id IN ('key_assertion', 'key_own')`,
      [TEAM_ID]
    );
    const link = {
      attachmentIndex: null,
      createdByUserId: "usr_member",
      documentId: "doc_xml",
      expiresAt: new Date(Date.now() + 60_000),
      format: "xml" as const,
      grantId: null,
      id: "link",
    };
    try {
      expect(await holdsDownloadLinkAccess({ ...link, apiKeyId: "key_assertion", teamId: TEAM_ID })).toBe(true);
      expect(await holdsDownloadLinkAccess({ ...link, apiKeyId: "key_assertion", teamId: "team_elsewhere" })).toBe(false);
      expect(await holdsDownloadLinkAccess({ ...link, apiKeyId: "key_own", teamId: "team_elsewhere" })).toBe(true);
    } finally {
      await pool.query(`DELETE FROM principal_permissions WHERE principal_id IN ('key_assertion', 'key_own')`);
      await pool.query(`DELETE FROM api_keys WHERE id IN ('key_assertion', 'key_own')`);
      await pool.query(`UPDATE users SET is_admin = false WHERE id = 'usr_member'`);
      await pool.query(`DELETE FROM teams WHERE id = 'team_elsewhere'`);
    }
  });

  it("refuses a link made with an API key once the key expires or is deleted", async () => {
    await pool.query(`INSERT INTO api_keys (id, name, team_id, user_id, secret_hash) VALUES ('key_downloads', 'Key', $1, 'usr_member', $2)`, [
      TEAM_ID,
      await Bun.password.hash("secret", { algorithm: "bcrypt", cost: 4 }),
    ]);
    await pool.query(
      `INSERT INTO principal_permissions (principal_type, principal_id, team_id, permission_id) VALUES ('api_key', 'key_downloads', $1, 'exchange.documents.read')`,
      [TEAM_ID]
    );
    const withKey = `Basic ${Buffer.from("key_downloads:secret").toString("base64")}`;
    const { structuredContent } = await callTool("download_document", { documentId: "doc_xml", format: "xml" }, withKey);
    expect((await open(structuredContent.url)).status).toBe(200);

    await pool.query(`UPDATE api_keys SET expires_at = now() - interval '1 second' WHERE id = 'key_downloads'`);
    expect((await open(structuredContent.url)).status).toBe(403);

    const { deleteApiKey } = await import("@core/data/api-keys");
    await deleteApiKey("usr_member", TEAM_ID, "key_downloads");
    expect((await open(structuredContent.url)).status).toBe(404);
  });

  it("refuses to open one link too often, in plain text, while the client's other links still open", async () => {
    // The limits count in fixed windows, so the clock stays in one of them
    setSystemTime(new Date());
    try {
      const often = await callTool("download_document", { documentId: "doc_xml", format: "xml" });
      const other = await callTool("download_document", { documentId: "doc_xml", format: "json" });
      const opened = await Promise.all(Array.from({ length: 10 }, async () => (await open(often.structuredContent.url)).status));
      expect(opened).toEqual(Array(10).fill(200));

      const refused = await open(often.structuredContent.url);
      expect(refused.status).toBe(429);
      expect(refused.headers.get("content-type")).toStartWith("text/plain");
      expect(await refused.text()).toBe("Too many downloads. Try again in a moment.");
      expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(refused.headers.get("ratelimit")).toMatch(/^"peppol\.mcp_download\.link";a=0;w=\d+$/);
      expect((await open(other.structuredContent.url)).status).toBe(200);
    } finally {
      setSystemTime();
    }
  });

  it("purges links a day after they expired", async () => {
    const { purgeExpiredDownloadLinks } = await import("@peppol/data/document-download-links");
    await pool.query(`DELETE FROM peppol_document_download_links`);
    const recent = await callTool("download_document", { documentId: "doc_xml", format: "xml" });
    const old = await callTool("download_document", { documentId: "doc_xml", format: "json" });
    await pool.query(`UPDATE peppol_document_download_links SET expires_at = now() - interval '2 days' WHERE format = 'json'`);

    await purgeExpiredDownloadLinks();

    expect((await pool.query(`SELECT format FROM peppol_document_download_links`)).rows).toEqual([{ format: "xml" }]);
    expect((await open(old.structuredContent.url)).status).toBe(404);
    expect((await open(recent.structuredContent.url)).status).toBe(200);
  });

  it("doesn't hand out a link to another team's document", async () => {
    await pool.query(
      `INSERT INTO peppol_companies (id, team_id, name, address, postal_code, city, country, access_point_provider, smp_provider)
       VALUES ('cmp_other', 'team_other', 'Other BV', 'Kouter 2', '9000', 'Gent', 'BE', 'recommand-ap1', 'recommand-smp1')`
    );
    await seedDocument(pool, { id: "doc_other" });
    await pool.query(`UPDATE peppol_transmitted_documents SET company_id = 'cmp_other', team_id = 'team_other' WHERE id = 'doc_other'`);

    expect(await callTool("download_document", { documentId: "doc_other", format: "json" })).toMatchObject({
      isError: true,
      structuredContent: { code: "not_found" },
    });
  });

  it("marks documents as read and unread, and none when one isn't the team's", async () => {
    expect((await callTool("mark_documents_read", { documentIds: ["doc_xml", "doc_plain"] })).structuredContent).toEqual({
      documentIds: ["doc_xml", "doc_plain"],
      read: true,
    });
    expect(await readAt("doc_xml")).not.toBeNull();
    expect((await callTool("search_documents", { unreadOnly: true })).structuredContent.documents).toEqual([]);

    await callTool("mark_documents_read", { documentIds: ["doc_xml"], read: false });
    expect(await readAt("doc_xml")).toBeNull();

    expect(await callTool("mark_documents_read", { documentIds: ["doc_xml", "doc_other"] })).toMatchObject({
      isError: true,
      structuredContent: { code: "not_found" },
    });
    expect(await readAt("doc_xml")).toBeNull();
  });

  it("lists the team's labels, adds them to documents and removes them again", async () => {
    expect((await callTool("list_labels")).structuredContent.labels).toEqual([
      { colorHex: "#aa0000", externalId: null, id: "lbl_disputed", name: "Disputed" },
      { colorHex: "#00aa00", externalId: null, id: "lbl_paid", name: "Paid" },
    ]);

    await callTool("add_label", { documentIds: ["doc_xml", "doc_plain"], labelId: "lbl_paid" });
    await callTool("add_label", { documentIds: ["doc_xml"], labelId: "lbl_paid" });
    expect(await labelIds("doc_xml")).toEqual(["lbl_paid"]);
    expect(
      (await callTool("search_documents", { labelId: "lbl_paid" })).structuredContent.documents.map(({ id }: { id: string }) => id).toSorted()
    ).toEqual(["doc_plain", "doc_xml"]);

    await callTool("remove_label", { documentIds: ["doc_xml"], labelId: "lbl_paid" });
    expect(await labelIds("doc_xml")).toEqual([]);
    expect(await labelIds("doc_plain")).toEqual(["lbl_paid"]);
  });

  it("changes no labels when the label or a document isn't the team's", async () => {
    expect(await callTool("add_label", { documentIds: ["doc_xml"], labelId: "lbl_other" })).toMatchObject({
      isError: true,
      structuredContent: { code: "not_found" },
    });
    expect(await callTool("remove_label", { documentIds: ["doc_plain", "doc_other"], labelId: "lbl_paid" })).toMatchObject({
      isError: true,
      structuredContent: { code: "not_found" },
    });
    expect(await labelIds("doc_xml")).toEqual([]);
    expect(await labelIds("doc_plain")).toEqual(["lbl_paid"]);
  });
});
