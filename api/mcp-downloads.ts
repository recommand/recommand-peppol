import { audit } from "@core/lib/audit";
import { DOWNLOAD_LINK_PATH, findDownloadLink, holdsDownloadLinkAccess } from "@peppol/data/document-download-links";
import { getTransmittedDocument } from "@peppol/data/transmitted-documents";
import { checkPeppolEntitlementForTeamId, PEPPOL_ENTITLEMENTS } from "@peppol/lib/entitlements";
import { documentFile } from "@peppol/utils/document-files";
import { Server } from "@recommand/lib/api";
import type { Context } from "hono";
import { describeRoute } from "hono-openapi";

const server = new Server();

/** A short answer for the person who opened the link, in their browser. */
const refuse = (c: Context, status: 403 | 404 | 410 | 500, message: string) => {
  c.header("Cache-Control", "no-store");

  return c.text(message, status);
};

/**
 * A download link an MCP tool handed out. The random token in the path is the only credential: the person
 * opening it has no session for the API. The link it was stored for names its document, team and format,
 * and expires.
 */
const plainText = (description: string) => ({ description, content: { "text/plain": { schema: { type: "string" as const } } } });

const downloadLinkRouteDescription = describeRoute({
  hide: true,
  security: [],
  operationId: "openMcpDownloadLink",
  summary: "Open MCP Download Link",
  description:
    "Download the file an MCP download link points to. The token in the path is the credential. Answers the browser with the file, or with a short plain-text explanation.",
  tags: ["Documents"],
  responses: {
    "200": { description: "The document's file, as an attachment" },
    "403": plainText("The access the link was made with was withdrawn, or the team can no longer access its documents"),
    "404": plainText("The link, the document or the file does not exist"),
    "410": plainText("The link has expired"),
    "500": plainText("The file could not be prepared"),
  },
});

server.get("/mcp/downloads/:token", downloadLinkRouteDescription, async (c) => {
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
