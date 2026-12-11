import { createHash, randomBytes } from "node:crypto";
import { documentDownloadLinks } from "@peppol/db/schema";
import { appUrl } from "@peppol/utils/app-urls";
import type { DocumentFileFormat } from "@peppol/utils/document-files";
import { db } from "@recommand/db";
import { eq, lt } from "drizzle-orm";

/** How long a download link works: long enough to click it in a conversation, short enough that a copied link soon stops working. */
export const DOWNLOAD_LINK_LIFETIME_MS = 15 * 60 * 1000;

/** Where the links are served, under the API. */
export const DOWNLOAD_LINK_PATH = "/peppol/mcp/downloads";

/** How long an expired link is still recognized, so opening it says it expired rather than that it doesn't exist. */
const EXPIRED_LINK_RETENTION_MS = 24 * 60 * 60 * 1000;

// The prefix makes a leaked token easy to recognize
const TOKEN_PREFIX = "dlt_";

const hashToken = (token: string) => createHash("sha256").update(token).digest("base64url");

export type DownloadLink = {
  documentId: string;
  expiresAt: Date;
  format: DocumentFileFormat;
  id: string;
  teamId: string;
};

/**
 * Creates a link that downloads one document of the team in one format until it expires, without any other
 * credential: what an AI assistant hands its user, who opens it in a browser. The token is random and only
 * its hash is stored, so a link can't be forged or read back from the database.
 */
export const createDownloadLink = async (link: { documentId: string; format: DocumentFileFormat; teamId: string }) => {
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  const [created] = await db
    .insert(documentDownloadLinks)
    .values({ ...link, expiresAt: new Date(Date.now() + DOWNLOAD_LINK_LIFETIME_MS), tokenHash: hashToken(token) })
    .returning({ expiresAt: documentDownloadLinks.expiresAt, id: documentDownloadLinks.id });

  return { ...created!, url: appUrl(`/api${DOWNLOAD_LINK_PATH}/${token}`) };
};

/** The download a token is for, or why it can't be used. */
export const findDownloadLink = async (
  token: string,
  now = new Date()
): Promise<{ link: DownloadLink; status: "valid" } | { status: "expired" | "invalid" }> => {
  if (!token.startsWith(TOKEN_PREFIX)) {
    return { status: "invalid" };
  }

  const [link] = await db
    .select({
      documentId: documentDownloadLinks.documentId,
      expiresAt: documentDownloadLinks.expiresAt,
      format: documentDownloadLinks.format,
      id: documentDownloadLinks.id,
      teamId: documentDownloadLinks.teamId,
    })
    .from(documentDownloadLinks)
    .where(eq(documentDownloadLinks.tokenHash, hashToken(token)))
    .limit(1);
  if (!link) {
    return { status: "invalid" };
  }

  return link.expiresAt <= now ? { status: "expired" } : { link, status: "valid" };
};

/** Deletes the links that expired more than a day ago. */
export const purgeExpiredDownloadLinks = async () => {
  await db.delete(documentDownloadLinks).where(lt(documentDownloadLinks.expiresAt, new Date(Date.now() - EXPIRED_LINK_RETENTION_MS)));
};
