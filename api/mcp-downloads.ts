import { audit } from "@core/lib/audit";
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
 * too, so each link may only be opened so often.
 */
const downloadLimits = [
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
 * Offers the file as a download under its name. An attachment keeps the name its sender gave it, which can
 * hold characters a header can't carry, so those names also go in `filename*`, percent-encoded as UTF-8,
 * with an ASCII stand-in in `filename` for clients that don't read it.
 *
 * @see https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Disposition
 * @see https://www.rfc-editor.org/rfc/rfc6266#section-4.3
 * @see https://www.rfc-editor.org/rfc/rfc8187#section-3.2.1
 */
const contentDisposition = (filename: string) => {
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);

  return ascii === filename ? `attachment; filename="${filename}"` : `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
};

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
      // The document's own formats, the types Peppol allows attachments to have, and plain bytes for any other
      content: {
        "application/json": binaryFile,
        "application/octet-stream": binaryFile,
        "application/pdf": binaryFile,
        "application/vnd.oasis.opendocument.spreadsheet": binaryFile,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": binaryFile,
        "application/xml": binaryFile,
        "application/zip": binaryFile,
        "image/jpeg": binaryFile,
        "image/png": binaryFile,
        "text/csv": binaryFile,
      },
      description: "The document's file, or one of its attachments, as an attachment",
      headers: {
        "Content-Disposition": {
          description:
            "Offers the file as a download named after the document, or an attachment under its own name, with `filename*` for a name a header can't carry as it is.",
          schema: {
            examples: [
              'attachment; filename="doc_01JQZ8X0M4T7RB6K9V2NDHW3PA.pdf"',
              "attachment; filename=\"timesheet _.csv\"; filename*=UTF-8''timesheet%20%C3%BC.csv",
            ],
            type: "string" as const,
          },
        },
      },
    },
    "403": plainText("The access the link was made with was withdrawn, or the team can no longer access its documents"),
    "404": plainText("The link, the document or the file does not exist"),
    "410": plainText("The link has expired"),
    "429": plainText("The link was opened too often"),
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

  const { attachmentIndex, documentId, format, id: linkId, teamId } = verified.link;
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
    file = await documentFile(document, format, attachmentIndex);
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
    metadata: {
      ...(attachmentIndex === null ? {} : { attachmentIndex }),
      format,
      linkId,
      path: `/api${DOWNLOAD_LINK_PATH}/:token`,
      via: "mcp_download_link",
    },
    objectId: documentId,
    objectType: "peppol.document",
    subsystem: "peppol.mcp",
    teamId,
  });

  c.header("Cache-Control", "private, no-store");
  c.header("Content-Type", file.contentType);
  c.header("Content-Disposition", contentDisposition(file.filename));

  return c.body(file.body);
});

export default server;
