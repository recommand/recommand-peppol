import { createHash, randomBytes } from "node:crypto";
import { findGrant } from "@core/data/oauth-grants";
import type { ActorPrincipal } from "@core/data/principal-permissions";
import { hasPrincipalPermission } from "@core/data/principal-permissions";
import { lacksRequiredTwoFactor } from "@core/data/two-factor";
import { apiKeys, users } from "@core/db/schema";
import { isClientAssertionKey } from "@core/lib/oauth/client-assertion-key";
import { getTransmittedDocumentCompanyId } from "@peppol/data/transmitted-documents";
import { documentDownloadLinks } from "@peppol/db/schema";
import { COMPANY_RESOURCE_SCOPE_TYPE } from "@peppol/lib/permissions";
import { appUrl } from "@peppol/utils/app-urls";
import type { DocumentFileFormat } from "@peppol/utils/document-files";
import { db } from "@recommand/db";
import { eq, lt } from "drizzle-orm";

/** How long a download link works: long enough to click it in a conversation, short enough that a copied link soon stops working. */
export const DOWNLOAD_LINK_LIFETIME_MS = 15 * 60 * 1000;

/** What the credential that made a link has to hold, at the time and whenever the link is opened. */
export const DOWNLOAD_LINK_PERMISSION = "exchange.documents.read";

/** Where the links are served, under the API. */
export const DOWNLOAD_LINK_PATH = "/peppol/mcp/downloads";

/** How long an expired link is still recognized, so opening it says it expired rather than that it doesn't exist. */
const EXPIRED_LINK_RETENTION_MS = 24 * 60 * 60 * 1000;

// The prefix makes a leaked token easy to recognize
const TOKEN_PREFIX = "dlt_";

const hashToken = (token: string) => createHash("sha256").update(token).digest("base64url");

export type DownloadLink = {
  apiKeyId: string | null;
  attachmentIndex: number | null;
  createdByUserId: string;
  documentId: string;
  expiresAt: Date;
  format: DocumentFileFormat;
  grantId: string | null;
  id: string;
  teamId: string;
};

/** The columns that record who made a link, with the API key or OAuth grant they used. */
const creatorOf = (principal: ActorPrincipal) =>
  principal.type === "oauth_grant"
    ? { createdByUserId: principal.userId, grantId: principal.grantId }
    : principal.type === "api_key"
      ? { apiKeyId: principal.apiKeyId, createdByUserId: principal.ownerUserId }
      : { createdByUserId: principal.userId };

/**
 * Creates a link that downloads one document of the team in one format until it expires, without any other
 * credential: what an AI assistant hands its user, who opens it in a browser. The token is random and only
 * its hash is stored, so a link can't be forged or read back from the database.
 */
export const createDownloadLink = async ({
  principal,
  ...link
}: {
  attachmentIndex?: number;
  documentId: string;
  format: DocumentFileFormat;
  principal: ActorPrincipal;
  teamId: string;
}) => {
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  const [created] = await db
    .insert(documentDownloadLinks)
    .values({
      ...link,
      ...creatorOf(principal),
      expiresAt: new Date(Date.now() + DOWNLOAD_LINK_LIFETIME_MS),
      tokenHash: hashToken(token),
    })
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
      apiKeyId: documentDownloadLinks.apiKeyId,
      attachmentIndex: documentDownloadLinks.attachmentIndex,
      createdByUserId: documentDownloadLinks.createdByUserId,
      documentId: documentDownloadLinks.documentId,
      expiresAt: documentDownloadLinks.expiresAt,
      format: documentDownloadLinks.format,
      grantId: documentDownloadLinks.grantId,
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

/** Who made a link, as they act now, or `null` when the API key they made it with expired. */
const principalOf = async ({ apiKeyId, createdByUserId, grantId }: DownloadLink, now: Date): Promise<ActorPrincipal | null> => {
  if (grantId) {
    // Loads what the grant holds now, which is nothing once it's revoked
    return { grantId, type: "oauth_grant", userId: createdByUserId };
  }

  if (!apiKeyId) {
    return { type: "user", userId: createdByUserId };
  }

  const [key] = await db
    .select({ expiresAt: apiKeys.expiresAt, name: apiKeys.name, ownerIsAdmin: users.isAdmin, teamId: apiKeys.teamId, type: apiKeys.type })
    .from(apiKeys)
    .innerJoin(users, eq(users.id, apiKeys.userId))
    .where(eq(apiKeys.id, apiKeyId))
    .limit(1);
  if (!key || (key.expiresAt && key.expiresAt <= now)) {
    return null;
  }

  return { apiKeyId, ownerIsAdmin: key.ownerIsAdmin && !isClientAssertionKey(key), ownerUserId: createdByUserId, teamId: key.teamId, type: "api_key" };
};

// As `checkTeamAccess` decides for the request that made the link: it applies to an app that a member connected
const lacksTwoFactor = async ({ createdByUserId, grantId, teamId }: DownloadLink) =>
  !!grantId && !!(await findGrant(grantId))?.clientId && (await lacksRequiredTwoFactor(createdByUserId, teamId));

/**
 * Whether the credential that made a link may still download the document: the OAuth grant or API key it
 * used still exists and holds the permission for the document's company, and its user still holds the
 * permission in the team too, though an admin's API key doesn't need the admin to be a member. An app's
 * user also needs two-factor authentication where the team requires it. A link
 * outlives the request that made it, so revoking that access has to stop the link as well.
 */
export const holdsDownloadLinkAccess = async (link: DownloadLink, now = new Date()) => {
  const principal = await principalOf(link, now);
  if (!principal || (await lacksTwoFactor(link))) {
    return false;
  }

  // Without its document, only a credential that reaches the whole team passes, and the download then finds nothing
  const companyId = await getTransmittedDocumentCompanyId(link.teamId, link.documentId);

  return hasPrincipalPermission(
    principal,
    link.teamId,
    DOWNLOAD_LINK_PERMISSION,
    companyId ? { id: companyId, type: COMPANY_RESOURCE_SCOPE_TYPE } : null
  );
};

/** Deletes the links that expired more than a day ago. */
export const purgeExpiredDownloadLinks = async () => {
  await db.delete(documentDownloadLinks).where(lt(documentDownloadLinks.expiresAt, new Date(Date.now() - EXPIRED_LINK_RETENTION_MS)));
};
