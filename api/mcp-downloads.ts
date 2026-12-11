import { audit } from "@core/lib/audit";
import { getClientNetwork } from "@core/lib/client-ip";
import { rateLimit, withRateLimitHeaders } from "@core/lib/rate-limit";
import { DOWNLOAD_LINK_PATH, findDownloadLink, holdsDownloadLinkAccess } from "@peppol/data/document-download-links";
import { getTransmittedDocument } from "@peppol/data/transmitted-documents";
import { checkPeppolEntitlementForTeamId, PEPPOL_ENTITLEMENTS } from "@peppol/lib/entitlements";
import { documentFile } from "@peppol/utils/document-files";
import { Server } from "@recommand/lib/api";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { describeRoute } from "hono-openapi";

const server = new Server();

/** A short answer for the person who opened the link, in their browser. */
const refuse = (c: Context, status: 403 | 404 | 410 | 429 | 500, message: string) => {
  c.header("Cache-Control", "no-store");

  return c.text(message, status);
};

/**
 * Opening a link renders the PDF or builds the package again, and link previews and prefetchers open links
 * too, so each link, and each client, may only be opened so often. The network's limit comes first, so a
 * network over it doesn't get a counter written for every made-up token it tries.
 */
const downloadLimits = [
  { key: getClientNetwork, limit: 120, name: "peppol.mcp_download.ip", windowMs: 60 * 1_000 },
  // The token is only kept hashed, as part of its counter's key
  { key: (c: Context) => c.req.param("token") ?? null, limit: 10, name: "peppol.mcp_download.link", windowMs: 60 * 1_000 },
];

const countDownloads = rateLimit(downloadLimits, {});

const limitDownloads = createMiddleware(async (c, next) => {
  const limited = await countDownloads(c, next);

  // The limiter answers in JSON, while the person who opened the link reads the answer in their browser
  return limited ? refuse(c, 429, "Too many downloads. Try again in a moment.") : undefined;
});

/**
 * A download link an MCP tool handed out. The random token in the path is the only credential: the person
 * opening it has no session for the API. The link it was stored for names its document, team and format,
 * and expires.
 */
const plainText = (description: string) => ({ description, content: { "text/plain": { schema: { type: "string" as const } } } });

const binaryFile = { schema: { format: "binary", type: "string" as const } };

const downloadLinkRouteDescription = describeRoute({
  hide: true,
  security: [],
  operationId: "openMcpDownloadLink",
  summary: "Open MCP Download Link",
  description:
    "Download the file an MCP download link points to. The token in the path is the credential. Answers the browser with the file, or with a short plain-text explanation.",
  tags: ["Documents"],
  parameters: [
    {
      description: "The token the link carries, starting with `dlt_`.",
      in: "path",
      name: "token",
      required: true,
      schema: { type: "string" },
    },
  ],
  responses: withRateLimitHeaders(downloadLimits, {
    "200": {
      content: {
        "application/json": binaryFile,
        "application/pdf": binaryFile,
        "application/xml": binaryFile,
        "application/zip": binaryFile,
      },
      description: "The document's file, as an attachment",
      headers: {
        "Content-Disposition": {
          description: "Offers the file as a download named after the document.",
          schema: { examples: ['attachment; filename="doc_01JQZ8X0M4T7RB6K9V2NDHW3PA.pdf"'], type: "string" as const },
        },
      },
    },
    "403": plainText("The access the link was made with was withdrawn, or the team can no longer access its documents"),
    "404": plainText("The link, the document or the file does not exist"),
    "410": plainText("The link has expired"),
    "429": plainText("The link, or links from the same network, were opened too often"),
    "500": plainText("The file could not be prepared"),
  }),
});

server.get("/mcp/downloads/:token", downloadLinkRouteDescription, limitDownloads, async (c) => {
  // The token is the credential, so it's never sent on to another site as a referrer
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Content-Type-Options", "nosniff");

  const verified = await findDownloadLink(c.req.param("token"));
  if (verified.status !== "valid") {
    return verified.status === "expired"
      ? refuse(c, 410, "This download link has expired. Ask your assistant for a new one.")
      : refuse(c, 404, "This download link doesn't exist.");
  }

  if (!(await holdsDownloadLinkAccess(verified.link))) {
    return refuse(c, 403, "The access this download link was made with was withdrawn. Ask your assistant for a new one.");
  }

  const { documentId, format, id: linkId, teamId } = verified.link;
  // As the document routes do: a team that lost access to its documents can't read them through an older link
  const entitlement = await checkPeppolEntitlementForTeamId(teamId, PEPPOL_ENTITLEMENTS.DOCUMENT_ACCESS);
  if (!entitlement.allowed) {
    return refuse(c, 403, entitlement.message ?? "This team cannot access its documents.");
  }

  const document = await getTransmittedDocument(teamId, documentId);
  if (!document) {
    return refuse(c, 404, "This document doesn't exist anymore.");
  }

  let file: Awaited<ReturnType<typeof documentFile>>;
  try {
    file = await documentFile(document, format);
  } catch (error) {
    console.error(`Failed to produce the ${format} of document ${documentId} for a download link`, error);

    return refuse(c, 500, "This document couldn't be prepared for download. Try again later.");
  }

  if (!file) {
    return refuse(c, 404, "This document has no such file.");
  }

  await audit(c, {
    action: "download",
    // The token still works until the link expires, so the audit log records the route rather than the request's path
    metadata: { format, linkId, path: `/api${DOWNLOAD_LINK_PATH}/:token`, via: "mcp_download_link" },
    objectId: documentId,
    objectType: "peppol.document",
    subsystem: "peppol.mcp",
    teamId,
  });

  c.header("Cache-Control", "private, no-store");
  c.header("Content-Type", file.contentType);
  c.header("Content-Disposition", `attachment; filename="${file.filename}"`);

  return c.body(file.body);
});

export default server;
