import { resolveArratechEnvelope } from "@peppol/data/at/transaction-envelope";
import { notifyRecoveredSend, publishDocumentSent, sentDocumentFields } from "@peppol/data/outgoing-document-sent";
import { enqueueS3PrefixDeletions } from "@peppol/data/s3-deletion";
import { emailSourceKey } from "@peppol/data/offload/storage";
import { writeAuditEvent } from "@core/lib/audit";
import { publishEvent } from "@core/data/rules/events";
import type { Tx } from "@core/data/rules/db";
import {
  documentDeliveries,
  teamExtensions,
  providerDeliveryReports,
  transmittedDocuments,
} from "@peppol/db/schema";
import { sendSystemAlert } from "@peppol/utils/system-notifications/telegram";
import { db } from "@recommand/db";
import type { Logger } from "@recommand/lib/logger";
import { buildOutgoingTransferEvents } from "@peppol/data/outgoing-document-row";
import { recordUsageEvents } from "@peppol/data/usage";
import { and, eq, exists, gt, inArray, isNull, isNotNull, lt, notExists, or, sql, type SQL } from "drizzle-orm";
import { runEmailFallbackForDocument } from "./email-fallback-db";
import {
  attachDeliveries,
  deliveryStatusMoves,
  type DeliveryRow,
  type DocumentDelivery,
  type ProviderDeliveryReport,
  type WithDeliveries,
} from "./model";

export * from "./model";

// A report waits for its document for as long as a send can plausibly take to
// record it, with a wide margin. Older unmatched reports are dropped; a report
// whose delivery exists is retained until it can be applied.
const STAGED_REPORT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export type ProviderReportOutcome =
  /** The delivery moved to the reported status, and its owner was told. */
  | "applied"
  /** The delivery was already in a final status: a repeat or a stale report. */
  | "unchanged"
  /** No delivery has been recorded for the transaction yet; the report waits for it. */
  | "staged";

/** The document a delivery belongs to, as much of it as a status change needs. */
type DeliveryDocument = {
  hasEmailFallback: boolean;
  sentOverPeppol: boolean;
  emailSourceKey: string | null;
  id: string;
  type: string;
  senderId: string;
  receiverId: string | null;
  envelopeId: string | null;
};

const deliveryRowSelect = {
  id: documentDeliveries.id,
  transmittedDocumentId: documentDeliveries.transmittedDocumentId,
  channel: documentDeliveries.channel,
  address: documentDeliveries.address,
  status: documentDeliveries.status,
  statusChangedAt: documentDeliveries.statusChangedAt,
  failureCategory: documentDeliveries.failureCategory,
  failureMessage: documentDeliveries.failureMessage,
  failureProviderCode: documentDeliveries.failureProviderCode,
  providerTransactionId: documentDeliveries.providerTransactionId,
};

/**
 * Writes the deliveries of a freshly recorded document. Runs inside the transaction
 * that writes the document, so a document never exists without its deliveries.
 */
export async function insertDocumentDeliveries(
  tx: Tx,
  rows: (typeof documentDeliveries.$inferInsert)[]
): Promise<DocumentDelivery[]> {
  if (rows.length === 0) {
    return [];
  }
  return await tx.insert(documentDeliveries).values(rows).returning();
}

export async function listDocumentDeliveries(
  transmittedDocumentId: string
): Promise<DocumentDelivery[]> {
  return await db
    .select()
    .from(documentDeliveries)
    .where(eq(documentDeliveries.transmittedDocumentId, transmittedDocumentId))
    .orderBy(documentDeliveries.createdAt, documentDeliveries.id);
}

/**
 * Adds to each document its deliveries and their summary, in one query for the
 * whole page. Incoming documents never have any and are not looked up.
 */
export async function withDocumentDeliveries<
  T extends {
    id: string;
    direction: "incoming" | "outgoing";
    peppolMessageId?: string | null;
    peppolConversationId?: string | null;
    envelopeId?: string | null;
  },
>(documents: T[]): Promise<WithDeliveries<T>[]> {
  const outgoingIds = documents
    .filter((document) => document.direction === "outgoing")
    .map((document) => document.id);
  const rows: DeliveryRow[] = outgoingIds.length
    ? await db
        .select(deliveryRowSelect)
        .from(documentDeliveries)
        .where(inArray(documentDeliveries.transmittedDocumentId, outgoingIds))
        .orderBy(documentDeliveries.createdAt, documentDeliveries.id)
    : [];
  return attachDeliveries(documents, rows);
}

type FoundDelivery = { delivery: DocumentDelivery; document: DeliveryDocument };

async function findDelivery(where: SQL): Promise<FoundDelivery | undefined> {
  const [row] = await db
    .select({
      delivery: documentDeliveries,
      document: {
        emailSourceKey,
        sentOverPeppol: transmittedDocuments.sentOverPeppol,
        hasEmailFallback: sql<boolean>`${transmittedDocuments.emailFallback} IS NOT NULL`,
        id: transmittedDocuments.id,
        type: transmittedDocuments.type,
        senderId: transmittedDocuments.senderId,
        receiverId: transmittedDocuments.receiverId,
        envelopeId: transmittedDocuments.envelopeId,
      },
    })
    .from(documentDeliveries)
    .innerJoin(
      transmittedDocuments,
      eq(transmittedDocuments.id, documentDeliveries.transmittedDocumentId)
    )
    .where(where)
    .limit(1);
  return row;
}

/** A provider's reference is only meaningful within that provider. */
function findDeliveryByProviderTransaction(
  provider: string,
  providerTransactionId: string
): Promise<FoundDelivery | undefined> {
  return findDelivery(
    and(
      eq(documentDeliveries.provider, provider),
      eq(documentDeliveries.providerTransactionId, providerTransactionId)
    )!
  );
}

/**
 * The delivery a report names by our own id, provided the delivery was carried by
 * the reporting provider and, when both sides have one, under the same reference:
 * an id echoed back by the wrong provider or with another message's id is not
 * trusted over the reference match that follows.
 */
async function findDeliveryForReport(
  report: Pick<ProviderDeliveryReport, "provider" | "providerTransactionId" | "deliveryId" | "channel" | "useTestNetwork" | "payload">
): Promise<FoundDelivery | undefined> {
  if (report.deliveryId) {
    const named = await findDelivery(eq(documentDeliveries.id, report.deliveryId));
    if (
      named &&
      named.delivery.provider === report.provider &&
      (named.delivery.providerTransactionId === null ||
        named.delivery.providerTransactionId === report.providerTransactionId)
    ) {
      return named;
    }
  }
  const byTransaction = await findDeliveryByProviderTransaction(report.provider, report.providerTransactionId);
  if (byTransaction) return byTransaction;
  const envelope = report.payload.docInstanceId;
  if (report.channel !== "peppol" || report.provider !== "at-shared-ap-fr" ||
      typeof envelope !== "string" || !envelope) return;
  return findDelivery(and(
    eq(documentDeliveries.channel, "peppol"),
    eq(documentDeliveries.provider, report.provider),
    eq(documentDeliveries.useTestNetwork, report.useTestNetwork),
    isNull(documentDeliveries.providerTransactionId),
    eq(documentDeliveries.status, "pending"),
    eq(transmittedDocuments.direction, "outgoing"),
    eq(transmittedDocuments.envelopeId, envelope),
    eq(transmittedDocuments.sentOverPeppol, false),
    isNotNull(transmittedDocuments.emailFallback),
  )!);
}

/**
 * Moves a delivery to the status a report gives it, and tells the document's owner.
 * The move is a conditional update on the status the delivery was read in, so of two
 * callers applying reports to the same delivery only one gets to move it, and only
 * that one publishes the event: the customer hears about a change exactly once.
 * Returns false when the delivery was already final.
 */
async function applyReportToDelivery(
  delivery: DocumentDelivery,
  document: DeliveryDocument,
  report: Pick<
    ProviderDeliveryReport,
    "status" | "failure" | "eventId" | "eventType" | "payload" | "providerTransactionId"
  >
): Promise<boolean> {
  if (!deliveryStatusMoves(delivery.status, report.status)) {
    return false;
  }
  const now = new Date();
  const recover = delivery.channel === "peppol" && !document.sentOverPeppol && document.hasEmailFallback;
  const moved = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(documentDeliveries)
      .set({
        status: report.status,
        ...(recover && { providerTransactionId: report.providerTransactionId }),
        statusChangedAt: now,
        failureCategory: report.failure?.category ?? null,
        failureMessage: report.failure?.message ?? null,
        failureProviderCode: report.failure?.providerCode ?? null,
        providerEventId: report.eventId,
        providerEventType: report.eventType,
        providerPayload: report.payload,
        lastCheckedAt: now,
      })
      .where(
        and(
          eq(documentDeliveries.id, delivery.id),
          eq(documentDeliveries.status, delivery.status)
        )
      )
      .returning();
    if (!updated) {
      return null;
    }
    let recovered;
    if (recover) {
      const [confirmed] = await tx.update(transmittedDocuments)
        .set({ apTransactionId: report.providerTransactionId, sentOverPeppol: report.status === "delivered" })
        .where(eq(transmittedDocuments.id, document.id))
        .returning({ ...sentDocumentFields, parsed: transmittedDocuments.parsed });
      if (confirmed && report.status === "delivered") {
        const [team] = await tx.select({ isPlayground: teamExtensions.isPlayground })
          .from(teamExtensions).where(eq(teamExtensions.id, delivery.teamId));
        await publishDocumentSent(confirmed, "delivered", tx);
        recovered = { document: confirmed, isPlayground: team?.isPlayground ?? false };
        if (!recovered.isPlayground) {
          await recordUsageEvents(buildOutgoingTransferEvents({
            teamId: delivery.teamId, companyId: delivery.companyId,
            transmittedDocumentId: document.id, document: confirmed,
            delivery: { kind: "peppol", sentPeppol: true, as4Response: null, emailRecipients: [] },
          }), tx);
        }
      }
    }
    if (document.hasEmailFallback && delivery.channel === "peppol" && report.status === "delivered") {
      await tx.update(transmittedDocuments)
        .set({ emailFallback: null })
        .where(eq(transmittedDocuments.id, document.id));
      if (document.emailSourceKey) await enqueueS3PrefixDeletions(tx, [document.emailSourceKey]);
    }
    await publishEvent("peppol.document.delivery_status.v1", {
      teamId: delivery.teamId,
      aggregateType: "peppol.document",
      aggregateId: document.id,
      idempotencyKey: `peppol.document.delivery_status:${delivery.id}:${report.status}`,
      payload: {
        companyId: delivery.companyId,
        docType: document.type,
        senderId: document.senderId,
        receiverId: document.receiverId,
        envelopeId: document.envelopeId,
        deliveryId: delivery.id,
        channel: delivery.channel,
        address: delivery.address,
        status: report.status,
        previousStatus: delivery.status,
        failure: report.failure,
      },
      tx,
    });
    return { updated, recovered };
  });
  if (!moved) {
    return false;
  }
  if (moved.recovered) {
    await notifyRecoveredSend(moved.recovered.document, moved.recovered.isPlayground);
  }
  await writeAuditEvent({
    action: "update",
    subsystem: "peppol.documents",
    objectType: "peppol.document",
    objectId: document.id,
    teamId: delivery.teamId,
    reasonCode: report.status === "failed" ? "delivery_failed" : "delivery_confirmed",
    metadata: {
      deliveryId: delivery.id,
      channel: delivery.channel,
      provider: delivery.provider,
      providerTransactionId: moved.updated.providerTransactionId,
      status: report.status,
      previousStatus: delivery.status,
      failureCategory: report.failure?.category ?? null,
      failureProviderCode: report.failure?.providerCode ?? null,
    },
  });
  if (report.status === "failed") {
    sendSystemAlert(
      "Document Delivery Failed",
      `The ${delivery.channel} delivery of document ${document.id} (transaction ${moved.updated.providerTransactionId}) failed after the provider had accepted it.\n` +
        `${report.failure?.providerCode ?? "no code"} ${report.failure?.category ?? "other"}: ${report.failure?.message ?? "no error details"}`,
      "warning"
    );
    // The failure is committed above whatever happens here: the fallback email the
    // sender asked for is sent now, once, and a problem with it is reported rather
    // than allowed to fail the report that carried the failure.
    if (delivery.channel === "peppol") {
      await runEmailFallbackAfterFailure(document.id);
    }
  }
  return true;
}

/**
 * Sends, or resumes, the email fallback of a document whose Peppol delivery failed.
 * A problem with it is logged and alerted, never thrown: the failure that triggered
 * it is already committed, and the request stays with the document for a retry.
 */
async function runEmailFallbackAfterFailure(documentId: string): Promise<void> {
  try {
    const fallback = await runEmailFallbackForDocument(documentId);
    if (fallback.kind === "sent") {
      // The mail service may have reported on a message before its delivery was
      // written, as it can for a message sent in the send itself.
      await applyStagedDeliveryReports(fallback.deliveries);
    }
  } catch (error) {
    console.error("Failed to send the email fallback:", error);
    sendSystemAlert(
      "Email Fallback Failed",
      `The email fallback for document ${documentId} could not be sent after its Peppol delivery failed: ${error instanceof Error ? error.message : String(error)}`,
      "error"
    );
  }
}

/**
 * Applies what a provider reported about a transaction to the delivery it belongs
 * to. When no delivery has that transaction yet, because the report overtook the
 * send that is still recording its document, the report is kept and applied once
 * the document's deliveries are written. A retried report finds the delivery final
 * and changes nothing. Nothing is ever resent: the document's owner is told and
 * decides what to do.
 */
export async function applyProviderDeliveryReport(
  report: ProviderDeliveryReport,
  resolveEnvelope?: () => Promise<string | undefined>,
): Promise<ProviderReportOutcome> {
  let found = await findDeliveryForReport(report);
  // Only an unmatched report needs a provider lookup. Keep the report for
  // reconciliation if the provider cannot identify the original envelope.
  if (!found && !report.payload.docInstanceId && resolveEnvelope) {
    const docInstanceId = await resolveEnvelope().catch(() => undefined);
    if (docInstanceId) {
      report = { ...report, payload: { ...report.payload, docInstanceId } };
      found = await findDeliveryForReport(report);
    }
  }
  if (found) {
    if (await applyReportToDelivery(found.delivery, found.document, report)) {
      return "applied";
    }
    // A repeated failure report changes nothing, but the fallback its first
    // arrival should have sent may not have gone out, or may have stopped halfway:
    // the request is still with the document then, and this is its chance. When
    // it went out and was closed, this finds nothing to do.
    if (found.delivery.channel === "peppol" && found.delivery.status === "failed") {
      await runEmailFallbackAfterFailure(found.document.id);
    }
    return "unchanged";
  }

  await db
    .insert(providerDeliveryReports)
    .values({
      providerTransactionId: report.providerTransactionId,
      channel: report.channel,
      provider: report.provider,
      useTestNetwork: report.useTestNetwork,
      status: report.status,
      failureCategory: report.failure?.category ?? null,
      failureMessage: report.failure?.message ?? null,
      failureProviderCode: report.failure?.providerCode ?? null,
      eventId: report.eventId,
      eventType: report.eventType,
      payload: report.payload,
    })
    .onConflictDoNothing();

  // The document may have been recorded between the lookup above and the insert.
  // Its recording applies staged reports too, so whichever of the two finds the
  // delivery first moves it and the other finds it final.
  const applied = await applyStagedDeliveryReport(report.provider, report.providerTransactionId);
  if (applied === "staged") {
    sendSystemAlert(
      "Delivery Report For Unrecorded Transaction",
      `${report.provider} reported ${report.channel} transaction ${report.providerTransactionId} as ${report.status} before any document was recorded for it. ` +
        `The report is applied once the document is recorded.\n` +
        `${report.failure?.providerCode ?? "no code"} ${report.failure?.category ?? ""}: ${report.failure?.message ?? "no error details"}`,
      "warning"
    );
  }
  return applied;
}

/**
 * Applies the report a provider made for a transaction before its document existed,
 * if there is one. Called after a document's deliveries are written, and after a
 * report is staged in case the document arrived in the meantime.
 */
export async function applyStagedDeliveryReport(
  provider: string,
  providerTransactionId: string
): Promise<ProviderReportOutcome> {
  const stagedKey = and(
    eq(providerDeliveryReports.provider, provider),
    eq(providerDeliveryReports.providerTransactionId, providerTransactionId)
  );
  const [staged] = await db
    .select()
    .from(providerDeliveryReports)
    .where(stagedKey)
    .limit(1);
  if (!staged) {
    return "unchanged";
  }
  const found = await findDeliveryForReport(staged);
  if (!found) {
    return "staged";
  }
  const applied = await applyReportToDelivery(found.delivery, found.document, {
    providerTransactionId,
    status: staged.status as ProviderDeliveryReport["status"],
    failure:
      staged.status === "failed"
        ? {
            category: staged.failureCategory ?? "other",
            message: staged.failureMessage,
            providerCode: staged.failureProviderCode,
          }
        : null,
    eventId: staged.eventId,
    eventType: staged.eventType,
    payload: staged.payload,
  });
  // Applied or found final: either way the report has reached its delivery.
  await db.delete(providerDeliveryReports).where(stagedKey);
  return applied ? "applied" : "unchanged";
}

/**
 * Applies the reports that were staged for freshly written deliveries, if any of
 * their providers reported before the document existed. Each is tried on its own so
 * one that cannot be checked does not hide the others; the failure is reported.
 */
export async function applyStagedDeliveryReports(
  deliveries: readonly Pick<DocumentDelivery, "id" | "provider" | "providerTransactionId">[],
  envelopeId?: string | null,
): Promise<void> {
  for (const delivery of deliveries) {
    if (!delivery.provider) continue;
    try {
      if (delivery.providerTransactionId) {
        await applyStagedDeliveryReport(delivery.provider, delivery.providerTransactionId);
      } else if (envelopeId && delivery.provider === "at-shared-ap-fr") {
        const reports = await db.select({ id: providerDeliveryReports.providerTransactionId })
          .from(providerDeliveryReports)
          .where(and(eq(providerDeliveryReports.provider, delivery.provider),
            sql`${providerDeliveryReports.payload}->>'docInstanceId' = ${envelopeId}`));
        for (const report of reports) await applyStagedDeliveryReport(delivery.provider, report.id);
      }
    } catch (error) {
      console.error("Failed to apply a staged delivery report:", error);
      sendSystemAlert(
        "Delivery Report Not Applied",
        `Could not check for a delivery report for ${delivery.provider} transaction ${delivery.providerTransactionId} of delivery ${delivery.id}.`,
        "error"
      );
    }
  }
}

function matchingStagedDelivery() {
  return db
    .select({ id: documentDeliveries.id })
    .from(documentDeliveries)
    .where(and(
      eq(documentDeliveries.provider, providerDeliveryReports.provider),
      or(
        eq(documentDeliveries.providerTransactionId, providerDeliveryReports.providerTransactionId),
        and(
          eq(documentDeliveries.provider, "at-shared-ap-fr"),
          eq(documentDeliveries.channel, "peppol"),
          eq(documentDeliveries.status, "pending"),
          eq(documentDeliveries.useTestNetwork, providerDeliveryReports.useTestNetwork),
          isNull(documentDeliveries.providerTransactionId),
          exists(db.select({ id: transmittedDocuments.id }).from(transmittedDocuments).where(and(
            eq(transmittedDocuments.id, documentDeliveries.transmittedDocumentId),
            eq(transmittedDocuments.sentOverPeppol, false),
            isNotNull(transmittedDocuments.emailFallback),
            sql`${transmittedDocuments.envelopeId} = ${providerDeliveryReports.payload}->>'docInstanceId'`,
          ))),
        ),
      ),
    ));
}

const ENVELOPE_RETRY_WINDOW_MS = 2 * 60 * 60 * 1000;

async function recoverMissingEnvelopes(logger: Logger) {
  const reports = providerDeliveryReports;
  const missingEnvelope = sql`nullif(${reports.payload}->>'docInstanceId', '') is null`;
  const pending = db.select({ id: documentDeliveries.id })
    .from(documentDeliveries)
    .where(and(
      eq(documentDeliveries.provider, reports.provider),
      eq(documentDeliveries.useTestNetwork, reports.useTestNetwork),
      eq(documentDeliveries.channel, "peppol"),
      eq(documentDeliveries.status, "pending"),
      isNull(documentDeliveries.providerTransactionId),
    ));
  const unmatched = await db.select({
    transactionId: reports.providerTransactionId,
    useTestNetwork: reports.useTestNetwork,
  }).from(reports).where(and(
    eq(reports.provider, "at-shared-ap-fr"),
    eq(reports.channel, "peppol"),
    eq(reports.status, "failed"),
    eq(reports.eventType, "transaction.send_failed"),
    gt(reports.reportedAt, new Date(Date.now() - ENVELOPE_RETRY_WINDOW_MS)),
    missingEnvelope,
    exists(pending),
    notExists(matchingStagedDelivery()),
  )).orderBy(sql`random()`).limit(20);

  for (const { transactionId, useTestNetwork } of unmatched) {
    try {
      const envelope = await resolveArratechEnvelope(transactionId, useTestNetwork);
      if (!envelope) continue;
      await db.update(reports).set({
        payload: sql`jsonb_set(${reports.payload}, '{docInstanceId}', to_jsonb(${envelope}::text))`,
      }).where(and(
        eq(reports.provider, "at-shared-ap-fr"),
        eq(reports.providerTransactionId, transactionId),
        eq(reports.useTestNetwork, useTestNetwork),
        missingEnvelope,
      ));
    } catch (error) {
      logger.warn(`Could not recover the envelope for transaction ${transactionId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

export async function drainStagedDeliveryReports(logger: Logger): Promise<number> {
  await recoverMissingEnvelopes(logger);
  const reports = await db
    .select({
      provider: providerDeliveryReports.provider,
      reference: providerDeliveryReports.providerTransactionId,
    })
    .from(providerDeliveryReports)
    .where(exists(matchingStagedDelivery()))
    .orderBy(
      providerDeliveryReports.reportedAt,
      providerDeliveryReports.provider,
      providerDeliveryReports.providerTransactionId
    )
    .limit(100);
  let applied = 0;
  for (const report of reports) {
    try {
      if (await applyStagedDeliveryReport(report.provider, report.reference) === "applied") {
        applied++;
      }
    } catch (error) {
      logger.error(
        `Could not replay delivery report ${report.provider}/${report.reference}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  return applied;
}

export async function pruneStagedDeliveryReports(): Promise<number> {
  const deleted = await db
    .delete(providerDeliveryReports)
    .where(
      and(
        notExists(matchingStagedDelivery()),
        lt(
          providerDeliveryReports.reportedAt,
          new Date(Date.now() - STAGED_REPORT_RETENTION_MS)
        )
      )
    )
    .returning({ providerTransactionId: providerDeliveryReports.providerTransactionId });
  return deleted.length;
}
