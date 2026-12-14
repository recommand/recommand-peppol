import { RULE_DELIVERY_MAX_ATTEMPTS } from "@core/data/rules/deliveries";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@recommand/db";
import {
  countTeamRuleDeliveries,
  listTeamRuleDeliveries,
  type DeliveryCursor,
  type RuleDeliveryOutcome,
  type TeamRuleDeliveriesFilter,
} from "@core/data/rules/team-deliveries";
import { transmittedDocuments } from "@peppol/db/schema";
import { getDocumentSummary } from "@peppol/lib/client/document-summary";

/**
 * What a team's automation rules sent, newest first: every webhook and email of
 * `rule_action_deliveries`, with the document each is about when there is one.
 */

/** The aggregate type of the events about a document. */
export const DOCUMENT_AGGREGATE_TYPE = "peppol.document";

export const deliveryLogTypes = ["webhook", "email"] as const;
export type DeliveryLogType = (typeof deliveryLogTypes)[number];

export type DeliveryLogFilter = {
  type?: DeliveryLogType;
  ruleId?: string;
  /** Only the deliveries of events about this document. */
  documentId?: string;
  outcome?: RuleDeliveryOutcome;
  /** Only test deliveries (true) or only real ones (false); both when left out. */
  test?: boolean;
  /** Only deliveries created at or after this time. */
  since?: Date;
};

export type DeliveryLogDocument = {
  id: string;
  direction: "incoming" | "outgoing";
  type: string;
  number: string | null;
  counterparty: string | null;
};

export type DeliveryLogEntry = {
  type: DeliveryLogType;
  id: string;
  outcome: RuleDeliveryOutcome;
  status: "pending" | "in_flight" | "succeeded" | "failed" | "giving_up";
  /** Where it went: the webhook URL or the email addresses. */
  target: string | null;
  documentId: string | null;
  /** The document the delivery is about, when it still exists and the caller may read it. */
  document: DeliveryLogDocument | null;
  error: string | null;
  createdAt: Date;
  /** When the outcome last changed. */
  updatedAt: Date;
  ruleId: string;
  ruleName: string;
  actionIndex: number;
  eventType: string;
  aggregateType: string | null;
  aggregateId: string | null;
  httpStatus: number | null;
  durationMs: number | null;
  attempts: number;
  /** How often it is tried before it is given up; a test is tried once. */
  maxAttempts: number;
  retryAt: Date;
  /** Sent with a sample event from "Send test event". */
  isTest: boolean;
  cursor: DeliveryCursor;
};

function toTeamFilter(filter: DeliveryLogFilter): TeamRuleDeliveriesFilter {
  return {
    actionType: filter.type,
    ruleId: filter.ruleId,
    aggregate: filter.documentId ? { type: DOCUMENT_AGGREGATE_TYPE, id: filter.documentId } : undefined,
    outcome: filter.outcome,
    test: filter.test,
    since: filter.since,
  };
}

/** How many deliveries the filter lists in all, over every page. */
export function countDeliveryLog(teamId: string, filter: DeliveryLogFilter) {
  return countTeamRuleDeliveries(teamId, toTeamFilter(filter));
}

/** The documents the entries are about, by id, with what a list shows of them. */
async function loadDocuments(teamId: string, ids: string[]) {
  const documents = new Map<string, DeliveryLogDocument>();
  if (ids.length === 0) return documents;

  // Only the parts of the parsed document a summary reads, not its lines.
  const rows = await db
    .select({
      id: transmittedDocuments.id,
      direction: transmittedDocuments.direction,
      type: transmittedDocuments.type,
      senderId: transmittedDocuments.senderId,
      receiverId: transmittedDocuments.receiverId,
      parsed: sql<Record<string, unknown> | null>`jsonb_build_object(
        'invoiceNumber', ${transmittedDocuments.parsed} -> 'invoiceNumber',
        'creditNoteNumber', ${transmittedDocuments.parsed} -> 'creditNoteNumber',
        'seller', jsonb_build_object('name', ${transmittedDocuments.parsed} -> 'seller' -> 'name'),
        'buyer', jsonb_build_object('name', ${transmittedDocuments.parsed} -> 'buyer' -> 'name')
      )`,
    })
    .from(transmittedDocuments)
    .where(and(eq(transmittedDocuments.teamId, teamId), inArray(transmittedDocuments.id, ids)));

  for (const row of rows) {
    const summary = getDocumentSummary(row);
    documents.set(row.id, {
      id: row.id,
      direction: row.direction,
      type: row.type,
      number: summary.number,
      counterparty: summary.counterpartyName ?? summary.counterpartyAddress,
    });
  }
  return documents;
}

export async function listDeliveryLog(
  teamId: string,
  filter: DeliveryLogFilter,
  {
    before,
    limit,
    withDocuments,
  }: {
    before?: DeliveryCursor | null;
    limit: number;
    /** Whether the caller may read the team's documents, to name the one each delivery is about. */
    withDocuments: boolean;
  }
): Promise<{ entries: DeliveryLogEntry[]; nextCursor: DeliveryCursor | null }> {
  const { deliveries, nextCursor } = await listTeamRuleDeliveries(teamId, toTeamFilter(filter), {
    before: before ?? null,
    limit,
  });

  const entries: DeliveryLogEntry[] = deliveries.map((delivery) => ({
    type: delivery.actionType === "email" ? "email" : "webhook",
    id: delivery.id,
    outcome: delivery.outcome,
    status: delivery.status,
    target: delivery.target,
    documentId: delivery.aggregateType === DOCUMENT_AGGREGATE_TYPE ? delivery.aggregateId : null,
    document: null,
    error: delivery.lastError,
    createdAt: delivery.createdAt,
    updatedAt: delivery.processedAt ?? delivery.updatedAt ?? delivery.createdAt,
    ruleId: delivery.ruleId,
    ruleName: delivery.ruleName,
    actionIndex: delivery.actionIndex,
    eventType: delivery.eventType,
    aggregateType: delivery.aggregateType,
    aggregateId: delivery.aggregateId,
    httpStatus: delivery.lastResponseStatus,
    durationMs: delivery.lastDurationMs,
    attempts: delivery.attempts,
    maxAttempts: delivery.isTest ? 1 : RULE_DELIVERY_MAX_ATTEMPTS,
    retryAt: delivery.retryAt,
    isTest: delivery.isTest,
    cursor: delivery.cursor,
  }));

  if (withDocuments) {
    const documents = await loadDocuments(
      teamId,
      [...new Set(entries.map((entry) => entry.documentId).filter((id): id is string => Boolean(id)))]
    );
    for (const entry of entries) {
      entry.document = entry.documentId ? (documents.get(entry.documentId) ?? null) : null;
    }
  }

  return { entries, nextCursor };
}
