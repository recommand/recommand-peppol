import type { IdempotencyKeyRecord } from "@core/data/idempotency-keys";
import { IDEMPOTENCY_KEY_RETENTION_MS, idempotencyKeyIsStale } from "@core/data/idempotency-keys";
import type { ActorPrincipal } from "@core/data/principal-permissions";
import { idempotencyKeys } from "@core/db/schema";
import { preparedSends } from "@peppol/db/schema";
import type { SendDocument } from "@peppol/utils/parsing/send-document";
import { sendDocumentScope } from "@peppol/utils/pipelines/sending/idempotency";
import { db } from "@recommand/db";
import { and, eq, getTableColumns, gt, isNull, lt, notExists, sql } from "drizzle-orm";

/** How long a prepared document can be sent: long enough to show it to the user and get their approval. */
const PREPARED_SEND_LIFETIME_MS = 15 * 60 * 1_000;

export type PreparedSend = typeof preparedSends.$inferSelect;

export type SendOutcome = IdempotencyKeyRecord & { stale: boolean };

/** The columns that record who prepared a document, with the API key or OAuth grant they used. */
const creatorOf = (principal: ActorPrincipal) => {
  if (principal.type === "installation" || principal.type === "service") {
    throw new Error("Only a user, or a credential of one, can prepare a document to send");
  }

  return principal.type === "oauth_grant"
    ? { apiKeyId: null, createdByUserId: principal.userId, grantId: principal.grantId }
    : principal.type === "api_key"
      ? { apiKeyId: principal.apiKeyId, createdByUserId: principal.ownerUserId, grantId: null }
      : { apiKeyId: null, createdByUserId: principal.userId, grantId: null };
};

/** Stores a document prepared to send, for the credential that prepared it to send. */
export const createPreparedSend = async ({
  principal,
  ...preparedSend
}: {
  companyId: string;
  fixedRoute: boolean;
  input: SendDocument;
  principal: ActorPrincipal;
  teamId: string;
}) => {
  const [created] = await db
    .insert(preparedSends)
    .values({ ...preparedSend, ...creatorOf(principal), expiresAt: new Date(Date.now() + PREPARED_SEND_LIFETIME_MS) })
    .returning();

  return created!;
};

/**
 * Deletes the prepared documents nobody can ask about anymore. A handle that expired is answered for a day,
 * as `expired`, and for as long as the idempotency key its send went out under holds that send's outcome,
 * however late the send finished: a repeat gets that outcome rather than hearing there's no such document.
 */
export const purgeExpiredPreparedSends = async () => {
  const now = new Date();
  await db.delete(preparedSends).where(
    and(
      lt(preparedSends.expiresAt, new Date(now.getTime() - IDEMPOTENCY_KEY_RETENTION_MS)),
      notExists(
        db
          .select({ id: idempotencyKeys.id })
          .from(idempotencyKeys)
          .where(
            and(
              eq(idempotencyKeys.teamId, preparedSends.teamId),
              // The scope of the company the document was prepared for, as `sendDocumentScope()` writes it
              eq(idempotencyKeys.scope, sql`${sendDocumentScope("")} || ${preparedSends.companyId}`),
              eq(idempotencyKeys.key, preparedSends.id),
              gt(idempotencyKeys.expiresAt, now)
            )
          )
      )
    )
  );
};

/**
 * A document the credential prepared in the team, or null when there's none with that ID, also when another
 * team or another credential of the team prepared it: another connected app or API key of the same user
 * included, so a handle that leaks to one can't be sent by it.
 */
export const getPreparedSend = async (teamId: string, id: string, principal: ActorPrincipal): Promise<PreparedSend | null> => {
  const { apiKeyId, createdByUserId, grantId } = creatorOf(principal);
  const [preparedSend] = await db
    .select()
    .from(preparedSends)
    .where(
      and(
        eq(preparedSends.id, id),
        eq(preparedSends.teamId, teamId),
        eq(preparedSends.createdByUserId, createdByUserId),
        apiKeyId ? eq(preparedSends.apiKeyId, apiKeyId) : isNull(preparedSends.apiKeyId),
        grantId ? eq(preparedSends.grantId, grantId) : isNull(preparedSends.grantId)
      )
    )
    .limit(1);

  return preparedSend ?? null;
};

/**
 * What a prepared document's send came to, as the idempotency key it went out under holds it: the response
 * it ended with, success or failure, a send that ended without one, or one still running, `stale` once it
 * ran longer than a send can. Null when the key holds nothing: the document wasn't sent, or its send was
 * refused before anything went out, which freed the key.
 */
export const getSendOutcome = async (preparedSend: PreparedSend): Promise<SendOutcome | null> => {
  const [key] = await db
    .select({ ...getTableColumns(idempotencyKeys), stale: idempotencyKeyIsStale })
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.teamId, preparedSend.teamId),
        eq(idempotencyKeys.scope, sendDocumentScope(preparedSend.companyId)),
        eq(idempotencyKeys.key, preparedSend.id),
        gt(idempotencyKeys.expiresAt, new Date())
      )
    )
    .limit(1);

  return key ?? null;
};
