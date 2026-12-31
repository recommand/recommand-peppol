import { documentDeliveries, labels, supportedDocumentTypeEnum, transmittedDocuments, transmittedDocumentLabels } from "@peppol/db/schema";
import { db } from "@recommand/db";
import { eq, and, or, sql, desc, asc, exists, isNull, isNotNull, inArray, ilike, gte, lt, count, type SQL } from "drizzle-orm";
import type { Label } from "@peppol/data/labels";
import type { FrenchReportingStatusSummary } from "./fr-reporting-submissions";
import type { DeliveryStatus, DeliverySummary } from "./deliveries/model";
import { removeAttachmentsFromParsedDocument } from "@peppol/utils/parsing/remove-attachments";
import {
  offloadedDocumentS3Prefixes,
  offloadedDocumentSelect,
  resolveDocumentParsedWithAttachments,
  resolveDocumentXml,
  teamDocumentsS3Prefix,
} from "./offload/storage";
import { enqueueS3PrefixDeletions } from "./s3-deletion";
import { UNKNOWN_OUTCOME_AFTER_MS } from "@peppol/lib/client/document-status";
import {
  mapWithConcurrency,
  S3_REQUEST_CONCURRENCY,
} from "@peppol/utils/concurrency";
import {
  type DocumentListCursor,
  InvalidDocumentCursorError,
  TRANSMITTED_DOCUMENT_SORTS,
  type TransmittedDocumentSort,
  decodeDocumentCursor,
  encodeDocumentCursor,
  sortNeedsCursorKey,
} from "./transmitted-documents-cursor";
export {
  InvalidDocumentCursorError,
  TRANSMITTED_DOCUMENT_SORTS,
  type TransmittedDocumentSort,
};

export type TransmittedDocument = typeof transmittedDocuments.$inferSelect;
export type InsertTransmittedDocument = typeof transmittedDocuments.$inferInsert;
type TransmittedDocumentSearchField = "senderName" | "receiverName" | "documentNumber" | "searchText";
type TransmittedDocumentLabel = Omit<Label, "teamId" | "createdAt" | "updatedAt">;
type InternalProviderField = "accessPointProvider" | "smpProvider" | "apTransactionId" | "externalReferenceId" | "emailFallback" | "emailContent";
export type PublicTransmittedDocument = Omit<
  TransmittedDocument,
  TransmittedDocumentSearchField | InternalProviderField | "offloadClaimedAt"
>;
export type PublicTransmittedDocumentWithLabels = PublicTransmittedDocument & {
  labels?: TransmittedDocumentLabel[];
  /** Present on filed reports once the API has attached where they stand. */
  reporting?: FrenchReportingStatusSummary | null;
  /** Present once the API has attached where the document stands with each recipient. */
  deliveries?: DeliverySummary[];
  deliveryStatus?: DeliveryStatus | null;
};

// Internal storage-location fields that must never be exposed to API consumers.
type InternalStorageField = "xmlLocation" | "attachmentsLocation" | "originalPayloadLocation" | "originalPayloadContainerFormat" | "s3KeyPrefix";

// Create a type that excludes the body field but includes parsed data
export type TransmittedDocumentWithoutBody = Omit<PublicTransmittedDocument, "xml" | InternalStorageField> & {
  labels?: TransmittedDocumentLabel[];
  reporting?: FrenchReportingStatusSummary | null;
  deliveries?: DeliverySummary[];
  deliveryStatus?: DeliveryStatus | null;
};
type InboxTransmittedDocument = Omit<PublicTransmittedDocument, "xml" | InternalStorageField | "parsed"> & {
  labels?: TransmittedDocumentLabel[];
};

const publicTransmittedDocumentSelect = {
  id: transmittedDocuments.id,
  teamId: transmittedDocuments.teamId,
  companyId: transmittedDocuments.companyId,
  direction: transmittedDocuments.direction,
  senderId: transmittedDocuments.senderId,
  receiverId: transmittedDocuments.receiverId,
  docTypeId: transmittedDocuments.docTypeId,
  processId: transmittedDocuments.processId,
  countryC1: transmittedDocuments.countryC1,
  xml: transmittedDocuments.xml,
  xmlLocation: transmittedDocuments.xmlLocation,
  attachmentsLocation: transmittedDocuments.attachmentsLocation,
  originalPayloadLocation: transmittedDocuments.originalPayloadLocation,
  originalPayloadContainerFormat: transmittedDocuments.originalPayloadContainerFormat,
  s3KeyPrefix: transmittedDocuments.s3KeyPrefix,
  sentOverPeppol: transmittedDocuments.sentOverPeppol,
  sentOverEmail: transmittedDocuments.sentOverEmail,
  emailRecipients: transmittedDocuments.emailRecipients,
  type: transmittedDocuments.type,
  parsed: transmittedDocuments.parsed,
  validation: transmittedDocuments.validation,
  peppolMessageId: transmittedDocuments.peppolMessageId,
  peppolConversationId: transmittedDocuments.peppolConversationId,
  receivedPeppolSignalMessage: transmittedDocuments.receivedPeppolSignalMessage,
  envelopeId: transmittedDocuments.envelopeId,
  readAt: transmittedDocuments.readAt,
  createdAt: transmittedDocuments.createdAt,
  updatedAt: transmittedDocuments.updatedAt,
};

// API-facing shape of a document: xml and parsed payloads resolved from wherever
// they live (so offloaded documents are indistinguishable from in-database ones),
// and the internal storage-location fields removed so they are never exposed.
export type ApiTransmittedDocument = Omit<
  PublicTransmittedDocumentWithLabels,
  InternalStorageField
>;

export async function toApiTransmittedDocument(
  doc: PublicTransmittedDocumentWithLabels
): Promise<ApiTransmittedDocument> {
  const [xml, parsed] = await Promise.all([
    resolveDocumentXml(doc),
    resolveDocumentParsedWithAttachments(doc),
  ]);
  const { xmlLocation, attachmentsLocation, originalPayloadLocation, originalPayloadContainerFormat, s3KeyPrefix, ...rest } = doc;
  return { ...rest, xml, parsed };
}

async function getLabelsForDocuments(documentIds: string[]): Promise<Map<string, TransmittedDocumentLabel[]>> {
  const documentLabelsMap = new Map<string, TransmittedDocumentLabel[]>();

  if (documentIds.length === 0) {
    return documentLabelsMap;
  }

  const documentLabels = await db
    .select({
      documentId: transmittedDocumentLabels.transmittedDocumentId,
      id: labels.id,
      externalId: labels.externalId,
      name: labels.name,
      colorHex: labels.colorHex,
    })
    .from(transmittedDocumentLabels)
    .innerJoin(labels, eq(transmittedDocumentLabels.labelId, labels.id))
    .where(inArray(transmittedDocumentLabels.transmittedDocumentId, documentIds));

  for (const label of documentLabels) {
    const existing = documentLabelsMap.get(label.documentId) || [];
    documentLabelsMap.set(label.documentId, [
      ...existing,
      {
        id: label.id,
        externalId: label.externalId,
        name: label.name,
        colorHex: label.colorHex,
      },
    ]);
  }

  return documentLabelsMap;
}

/**
 * Where an outgoing document stands, the way the documents view shows it,
 * which `getDocumentStatus` computes for a single document:
 *
 * - `delivered`: arrived on a channel and failed on none, or handed to a
 *   channel before deliveries were recorded (then a send only succeeded once
 *   the channel accepted it);
 * - `unknown`: still awaiting the channel's confirmation after
 *   `UNKNOWN_OUTCOME_AFTER_MS`;
 * - `notSent`: never handed to a channel, such as a filed report.
 */
export const TRANSMITTED_DOCUMENT_OUTCOMES = ["delivered", "unknown", "notSent"] as const;
export type TransmittedDocumentOutcome = (typeof TRANSMITTED_DOCUMENT_OUTCOMES)[number];

// The total as a number, or null when the parsed document has none or it isn't
// numeric, so a malformed value sorts last instead of failing the query.
const parsedAmount = (field: "payableAmount" | "taxInclusiveAmount") => {
  const value = sql`(${transmittedDocuments.parsed} -> 'totals' ->> ${field})`;
  return sql`case when ${value} ~ '^-?[0-9]+(\.[0-9]+)?$' then ${value}::numeric end`;
};

const numberSortExpression = () => sql<string | null>`lower(${transmittedDocuments.documentNumber})`;
const counterpartySortExpression = () =>
  sql<string | null>`lower(case when ${transmittedDocuments.direction} = 'outgoing' then ${transmittedDocuments.receiverName} else ${transmittedDocuments.senderName} end)`;
const amountSortExpression = () =>
  sql<string | null>`coalesce(${parsedAmount("taxInclusiveAmount")}, ${parsedAmount("payableAmount")})`;
const cursorCreatedAtExpression = () =>
  sql<string>`to_char(${transmittedDocuments.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

function sortOrder(sort: TransmittedDocumentSort): SQL[] {
  const descending = sort.startsWith("-");
  const direction = (expression: SQL | typeof transmittedDocuments.createdAt) =>
    descending ? sql`${expression} desc nulls last` : sql`${expression} asc nulls last`;
  // created_at is never null, so where its nulls go changes nothing in the result.
  // It is spelled out to match the indexes on created_at, built `desc nulls last`:
  // PostgreSQL only reads an index in order, instead of sorting every match, when
  // the nulls come in the same place, and plain `desc` puts them first.
  const tieBreak = [sql`${transmittedDocuments.createdAt} desc nulls last`, desc(transmittedDocuments.id)];
  switch (sort.replace(/^-/, "")) {
    case "number":
      return [direction(numberSortExpression()), ...tieBreak];
    case "counterparty":
      return [direction(counterpartySortExpression()), ...tieBreak];
    case "amount":
      return [direction(amountSortExpression()), ...tieBreak];
    default:
      return descending
        ? tieBreak
        : [sql`${transmittedDocuments.createdAt} asc nulls first`, asc(transmittedDocuments.id)];
  }
}

function cursorKeySelectExpression(sort: TransmittedDocumentSort): SQL<string | null> {
  switch (sort.replace(/^-/, "")) {
    case "number":
      return numberSortExpression();
    case "counterparty":
      return counterpartySortExpression();
    case "amount":
      return sql<string | null>`(${amountSortExpression()})::text`;
    default:
      return sql<string | null>`null`;
  }
}

function cursorWhereCondition(cursor: DocumentListCursor): SQL {
  const cursorTimestamp = sql`${cursor.createdAt}::timestamptz`;
  const tieBreakDesc = sql`(${transmittedDocuments.createdAt}, ${transmittedDocuments.id}) < (${cursorTimestamp}, ${cursor.id})`;
  const field = cursor.sort.replace(/^-/, "");

  if (field === "createdAt") {
    return cursor.sort === "-createdAt"
      ? tieBreakDesc
      : sql`(${transmittedDocuments.createdAt}, ${transmittedDocuments.id}) > (${cursorTimestamp}, ${cursor.id})`;
  }

  const descending = cursor.sort.startsWith("-");
  const expression =
    field === "number"
      ? numberSortExpression()
      : field === "counterparty"
        ? counterpartySortExpression()
        : amountSortExpression();

  if (cursor.key === null || cursor.key === undefined) {
    return sql`(${expression} is null and ${tieBreakDesc})`;
  }

  const cursorValue = field === "amount" ? sql`${cursor.key}::numeric` : sql`${cursor.key}`;
  const comparison = descending
    ? sql`${expression} < ${cursorValue}`
    : sql`${expression} > ${cursorValue}`;

  return sql`(${expression} is null or ${comparison} or (${expression} = ${cursorValue} and ${tieBreakDesc}))`;
}

export interface TransmittedDocumentListFilters {
  companyId?: string[];
  labelId?: string[];
  direction?: "incoming" | "outgoing";
  search?: string;
  type?: (typeof supportedDocumentTypeEnum.enumValues)[number];
  from?: Date;
  to?: Date;
  isUnread?: boolean;
  envelopeId?: string | null;
  peppolMessageId?: string | null;
  peppolConversationId?: string | null;
  deliveryStatus?: DeliveryStatus;
  deliveryFailed?: boolean;
  outcome?: TransmittedDocumentOutcome;
  validation?: "invalid" | "not_supported" | "error";
}

const listTransmittedDocumentSelect = {
  id: transmittedDocuments.id,
  teamId: transmittedDocuments.teamId,
  companyId: transmittedDocuments.companyId,
  direction: transmittedDocuments.direction,
  senderId: transmittedDocuments.senderId,
  receiverId: transmittedDocuments.receiverId,
  docTypeId: transmittedDocuments.docTypeId,
  processId: transmittedDocuments.processId,
  countryC1: transmittedDocuments.countryC1,
  readAt: transmittedDocuments.readAt,
  createdAt: transmittedDocuments.createdAt,
  updatedAt: transmittedDocuments.updatedAt,
  type: transmittedDocuments.type,
  sentOverPeppol: transmittedDocuments.sentOverPeppol,
  sentOverEmail: transmittedDocuments.sentOverEmail,
  emailRecipients: transmittedDocuments.emailRecipients,
  parsed: transmittedDocuments.parsed,
  attachmentsLocation: transmittedDocuments.attachmentsLocation,
  originalPayloadLocation: transmittedDocuments.originalPayloadLocation,
  originalPayloadContainerFormat: transmittedDocuments.originalPayloadContainerFormat,
  s3KeyPrefix: transmittedDocuments.s3KeyPrefix,
  validation: transmittedDocuments.validation,
  peppolMessageId: transmittedDocuments.peppolMessageId,
  peppolConversationId: transmittedDocuments.peppolConversationId,
  receivedPeppolSignalMessage: transmittedDocuments.receivedPeppolSignalMessage,
  envelopeId: transmittedDocuments.envelopeId,
};

async function buildTransmittedDocumentWhereClause(
  teamId: string,
  filters: TransmittedDocumentListFilters
): Promise<SQL[] | null> {
  const {
    companyId,
    labelId,
    direction,
    search,
    type,
    from,
    to,
    isUnread,
    envelopeId,
    peppolMessageId,
    peppolConversationId,
    deliveryStatus,
    deliveryFailed,
    outcome,
    validation,
  } = filters;
  const trimmedSearch = search?.trim();
  const normalizedLabelIds = labelId ? [...new Set(labelId)] : undefined;

  const whereClause: SQL[] = [eq(transmittedDocuments.teamId, teamId)];
  if (companyId) {
    whereClause.push(inArray(transmittedDocuments.companyId, companyId));
  }
  if (normalizedLabelIds && normalizedLabelIds.length > 0) {
    const validLabelIds = await db
      .select({ id: labels.id })
      .from(labels)
      .where(and(eq(labels.teamId, teamId), inArray(labels.id, normalizedLabelIds)))
      .then((rows) => rows.map((row) => row.id));

    if (validLabelIds.length === 0) {
      return null;
    }

    whereClause.push(
      sql`exists (
        select 1
        from ${transmittedDocumentLabels}
        inner join ${labels} on ${transmittedDocumentLabels.labelId} = ${labels.id}
        where ${transmittedDocumentLabels.transmittedDocumentId} = ${transmittedDocuments.id}
          and ${labels.teamId} = ${teamId}
          and ${inArray(transmittedDocumentLabels.labelId, validLabelIds)}
      )`
    );
  }
  if (direction) {
    whereClause.push(eq(transmittedDocuments.direction, direction));
  }
  if (type) {
    whereClause.push(eq(transmittedDocuments.type, type));
  }
  if (trimmedSearch) {
    whereClause.push(ilike(transmittedDocuments.searchText, `%${trimmedSearch}%`));
  }
  if (from) {
    whereClause.push(gte(transmittedDocuments.createdAt, from));
  }
  if (to) {
    whereClause.push(lt(transmittedDocuments.createdAt, to));
  }
  if (isUnread !== undefined) {
    if (isUnread) {
      whereClause.push(isNull(transmittedDocuments.readAt));
    } else {
      whereClause.push(isNotNull(transmittedDocuments.readAt));
    }
  }
  if (envelopeId !== undefined && envelopeId !== null) {
    // A response refers to the envelope of the transmission it answers, which for a
    // retried delivery is that delivery's own rather than the document's first.
    whereClause.push(
      or(
        eq(transmittedDocuments.envelopeId, envelopeId),
        exists(
          db
            .select({ one: sql`1` })
            .from(documentDeliveries)
            .where(
              and(
                eq(documentDeliveries.transmittedDocumentId, transmittedDocuments.id),
                eq(documentDeliveries.envelopeId, envelopeId)
              )
            )
        )
      )!
    );
  } else if (envelopeId === null) {
    whereClause.push(isNull(transmittedDocuments.envelopeId));
  }
  if (peppolMessageId !== undefined && peppolMessageId !== null) {
    whereClause.push(eq(transmittedDocuments.peppolMessageId, peppolMessageId));
  } else if (peppolMessageId === null) {
    whereClause.push(isNull(transmittedDocuments.peppolMessageId));
  }
  if (peppolConversationId !== undefined && peppolConversationId !== null) {
    whereClause.push(eq(transmittedDocuments.peppolConversationId, peppolConversationId));
  } else if (peppolConversationId === null) {
    whereClause.push(isNull(transmittedDocuments.peppolConversationId));
  }
  // The same summary rule as summarizeDeliveryStatus, expressed over the deliveries
  // table: delivered if any delivery is, failed if all are, pending otherwise.
  const hasDeliveryWithStatus = (status: DeliveryStatus) =>
    sql`exists (select 1 from ${documentDeliveries} where ${documentDeliveries.transmittedDocumentId} = ${transmittedDocuments.id} and ${documentDeliveries.status} = ${status})`;
  const hasDeliveryNotInStatus = (status: DeliveryStatus) =>
    sql`exists (select 1 from ${documentDeliveries} where ${documentDeliveries.transmittedDocumentId} = ${transmittedDocuments.id} and ${documentDeliveries.status} <> ${status})`;
  // A failure counts while it is the latest delivery to its address: once a retry
  // to the same address followed it, the document's standing there is the retry's,
  // the same rule as currentDeliveries.
  const hasCurrentFailedDelivery = sql`exists (select 1 from ${documentDeliveries} failed where failed.transmitted_document_id = ${transmittedDocuments.id} and failed.status = 'failed' and not exists (select 1 from ${documentDeliveries} later where later.transmitted_document_id = failed.transmitted_document_id and later.channel = failed.channel and lower(later.address) = lower(failed.address) and (later.created_at, later.id) > (failed.created_at, failed.id)))`;
  if (deliveryStatus === "delivered") {
    whereClause.push(hasDeliveryWithStatus("delivered"));
  } else if (deliveryStatus === "failed") {
    whereClause.push(hasDeliveryWithStatus("failed"), sql`not ${hasDeliveryNotInStatus("failed")}`);
  } else if (deliveryStatus === "pending") {
    whereClause.push(hasDeliveryWithStatus("pending"), sql`not ${hasDeliveryWithStatus("delivered")}`);
  }
  if (deliveryFailed === true) {
    whereClause.push(hasCurrentFailedDelivery);
  } else if (deliveryFailed === false) {
    whereClause.push(sql`not ${hasCurrentFailedDelivery}`);
  }
  if (validation) {
    whereClause.push(sql`${transmittedDocuments.validation} ->> 'result' = ${validation}`);
  }
  if (outcome) {
    const unknownOutcomeCutoff = new Date(Date.now() - UNKNOWN_OUTCOME_AFTER_MS);
    const hasNoDeliveries = sql`not exists (select 1 from ${documentDeliveries} where ${documentDeliveries.transmittedDocumentId} = ${transmittedDocuments.id})`;
    const wasHandedToChannel = or(
      eq(transmittedDocuments.sentOverPeppol, true),
      eq(transmittedDocuments.sentOverEmail, true)
    )!;
    whereClause.push(eq(transmittedDocuments.direction, "outgoing"));
    if (outcome === "notSent") {
      whereClause.push(hasNoDeliveries, sql`not (${wasHandedToChannel})`);
    } else if (outcome === "delivered") {
      whereClause.push(
        or(
          and(hasDeliveryWithStatus("delivered"), sql`not ${hasCurrentFailedDelivery}`),
          and(hasNoDeliveries, wasHandedToChannel)
        )!
      );
    } else {
      whereClause.push(
        hasDeliveryWithStatus("pending"),
        sql`not ${hasDeliveryWithStatus("delivered")}`,
        sql`not ${hasCurrentFailedDelivery}`,
        // Aged from the document, and from a retry since, as `getDocumentStatus` does.
        lt(transmittedDocuments.createdAt, unknownOutcomeCutoff),
        sql`not exists (select 1 from ${documentDeliveries} recent where recent.transmitted_document_id = ${transmittedDocuments.id} and recent.status = 'pending' and recent.created_at >= ${unknownOutcomeCutoff})`
      );
    }
  }

  return whereClause;
}

type ListedDocumentRow = {
  id: string;
  teamId: string;
  companyId: string;
  direction: TransmittedDocument["direction"];
  senderId: string;
  receiverId: string | null;
  docTypeId: string;
  processId: string;
  countryC1: string;
  readAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  type: TransmittedDocument["type"];
  sentOverPeppol: TransmittedDocument["sentOverPeppol"];
  sentOverEmail: TransmittedDocument["sentOverEmail"];
  emailRecipients: TransmittedDocument["emailRecipients"];
  parsed: TransmittedDocument["parsed"];
  attachmentsLocation: TransmittedDocument["attachmentsLocation"];
  originalPayloadLocation: TransmittedDocument["originalPayloadLocation"];
  originalPayloadContainerFormat: TransmittedDocument["originalPayloadContainerFormat"];
  s3KeyPrefix: string | null;
  validation: TransmittedDocument["validation"];
  peppolMessageId: string | null;
  peppolConversationId: string | null;
  receivedPeppolSignalMessage: string | null;
  envelopeId: string | null;
};

async function hydrateTransmittedDocuments(
  documents: ListedDocumentRow[],
  excludeAttachments: boolean
): Promise<TransmittedDocumentWithoutBody[]> {
  const documentIds = documents.map((doc) => doc.id);
  const documentLabelsMap = await getLabelsForDocuments(documentIds);

  return mapWithConcurrency(
    documents,
    S3_REQUEST_CONCURRENCY,
    async (doc) => {
      const {
        attachmentsLocation,
        originalPayloadLocation,
        originalPayloadContainerFormat,
        s3KeyPrefix,
        ...publicDoc
      } = doc;
      return {
        ...publicDoc,
        labels: documentLabelsMap.get(doc.id) || [],
        parsed: excludeAttachments
          ? (removeAttachmentsFromParsedDocument(doc.parsed) as typeof doc.parsed)
          : await resolveDocumentParsedWithAttachments({
              parsed: doc.parsed,
              attachmentsLocation,
              s3KeyPrefix,
            }),
      };
    }
  );
}

/**
 * The most documents a capped count counts. Past it a count only says that there
 * are more: counting every match visits every matching row, which takes seconds for
 * a team with hundreds of thousands of documents, while a figure like "10,000+"
 * tells a person as much as the exact one would.
 */
export const DOCUMENT_COUNT_CAP = 10_000;

export type CappedDocumentCount = {
  /** The number of matching documents, or `DOCUMENT_COUNT_CAP` when there are more. */
  count: number;
  /** Whether more documents match than `count`. */
  isCapped: boolean;
};

async function countMatchingDocumentsUpTo(whereClause: SQL[], cap: number): Promise<CappedDocumentCount> {
  // The inner query stops at the first cap + 1 matches; selecting a constant
  // instead of a column lets it read only an index when one covers the filters.
  const matches = db
    .select({ match: sql<number>`1`.as("match") })
    .from(transmittedDocuments)
    .where(and(...whereClause))
    .limit(cap + 1)
    .as("matches");
  const [{ count: matched }] = await db.select({ count: count() }).from(matches);
  return matched > cap ? { count: cap, isCapped: true } : { count: matched, isCapped: false };
}

/** How many of a team's documents match the filters, up to `DOCUMENT_COUNT_CAP`. */
export async function countTransmittedDocuments(
  teamId: string,
  filters: TransmittedDocumentListFilters = {}
): Promise<CappedDocumentCount> {
  const whereClause = await buildTransmittedDocumentWhereClause(teamId, filters);
  if (!whereClause) {
    return { count: 0, isCapped: false };
  }
  return countMatchingDocumentsUpTo(whereClause, DOCUMENT_COUNT_CAP);
}

export async function getTransmittedDocuments(
  teamId: string,
  options: TransmittedDocumentListFilters & {
    page?: number;
    limit?: number;
    excludeAttachments?: boolean;
    sort?: TransmittedDocumentSort;
  } = {}
): Promise<{ documents: TransmittedDocumentWithoutBody[]; total: number }> {
  const { page = 1, limit = 10, excludeAttachments = false, sort = "-createdAt", ...filters } = options;
  const offset = (page - 1) * limit;

  const whereClause = await buildTransmittedDocumentWhereClause(teamId, filters);
  if (!whereClause) {
    return { documents: [], total: 0 };
  }

  const total = await db
    .select({ count: count() })
    .from(transmittedDocuments)
    .where(and(...whereClause))
    .then((rows) => rows[0].count);

  const documents = await db
    .select(listTransmittedDocumentSelect)
    .from(transmittedDocuments)
    .where(and(...whereClause))
    .orderBy(...sortOrder(sort))
    .limit(limit)
    .offset(offset);

  return {
    documents: await hydrateTransmittedDocuments(documents, excludeAttachments),
    total,
  };
}

export async function getTransmittedDocumentsFeed(
  teamId: string,
  options: TransmittedDocumentListFilters & {
    limit?: number;
    cursor?: string;
    excludeAttachments?: boolean;
    sort?: TransmittedDocumentSort;
    /** Whether the first batch counts the matching documents, up to `DOCUMENT_COUNT_CAP`. Defaults to true. */
    includeTotal?: boolean;
  } = {}
): Promise<{
  documents: TransmittedDocumentWithoutBody[];
  nextCursor: string | null;
  hasMore: boolean;
  total: number | null;
  isTotalCapped: boolean;
}> {
  const {
    limit = 50,
    cursor,
    excludeAttachments = false,
    sort = "-createdAt",
    includeTotal = true,
    ...filters
  } = options;
  const decodedCursor = cursor ? decodeDocumentCursor(cursor, sort) : null;
  const countsTotal = includeTotal && !decodedCursor;

  const whereClause = await buildTransmittedDocumentWhereClause(teamId, filters);
  if (!whereClause) {
    return { documents: [], nextCursor: null, hasMore: false, total: countsTotal ? 0 : null, isTotalCapped: false };
  }

  const totalCount = countsTotal ? await countMatchingDocumentsUpTo(whereClause, DOCUMENT_COUNT_CAP) : null;

  const queryWhere = decodedCursor
    ? [...whereClause, cursorWhereCondition(decodedCursor)]
    : whereClause;

  const rows = await db
    .select({
      ...listTransmittedDocumentSelect,
      _cursorCreatedAt: cursorCreatedAtExpression(),
      _cursorKey: cursorKeySelectExpression(sort),
    })
    .from(transmittedDocuments)
    .where(and(...queryWhere))
    .orderBy(...sortOrder(sort))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const lastRow = pageRows.at(-1);
  const nextCursor =
    hasMore && lastRow
      ? encodeDocumentCursor({
          sort,
          createdAt: lastRow._cursorCreatedAt,
          id: lastRow.id,
          ...(sortNeedsCursorKey(sort) ? { key: lastRow._cursorKey } : {}),
        })
      : null;

  const documents = await hydrateTransmittedDocuments(
    pageRows.map(({ _cursorCreatedAt: _, _cursorKey: __, ...doc }) => doc),
    excludeAttachments
  );

  return {
    documents,
    nextCursor,
    hasMore,
    total: totalCount?.count ?? null,
    isTotalCapped: totalCount?.isCapped ?? false,
  };
}

/**
 * Narrows a query to the documents of `companyIds`, for a credential that reaches some of the
 * team's companies only. Without them, nothing narrows: the caller reaches the whole team.
 */
const withinCompanies = (companyIds: string[] | undefined): SQL[] =>
  companyIds ? [inArray(transmittedDocuments.companyId, companyIds)] : [];

export async function getTransmittedDocumentsByIds(
  teamId: string,
  documentIds: string[],
  companyIds?: string[]
): Promise<PublicTransmittedDocumentWithLabels[]> {
  const uniqueDocumentIds = [...new Set(documentIds)];

  if (uniqueDocumentIds.length === 0) {
    return [];
  }

  const documents = await db
    .select(publicTransmittedDocumentSelect)
    .from(transmittedDocuments)
    .where(
      and(
        eq(transmittedDocuments.teamId, teamId),
        inArray(transmittedDocuments.id, uniqueDocumentIds),
        ...withinCompanies(companyIds)
      )
    )
    .orderBy(desc(transmittedDocuments.createdAt));

  if (documents.length !== uniqueDocumentIds.length) {
    throw new Error("Some documents were not found");
  }

  const documentLabelsMap = await getLabelsForDocuments(uniqueDocumentIds);

  return documents.map((doc) => ({
    ...doc,
    labels: documentLabelsMap.get(doc.id) || [],
  }));
}

export async function deleteTransmittedDocument(
  teamId: string,
  documentId: string
): Promise<void> {
  const docs = await db
    .select(offloadedDocumentSelect)
    .from(transmittedDocuments)
    .where(and(eq(transmittedDocuments.id, documentId), eq(transmittedDocuments.teamId, teamId)));
  // A delete of an id that no longer exists is answered like the first one:
  // the outcome the caller asked for holds, and a retried delete stays safe.

  // Offloaded S3 objects are removed by the background deletion worker;
  // enqueueing in the same transaction as the delete means they can never be
  // orphaned, and the request doesn't wait on S3.
  await db.transaction(async (tx) => {
    await enqueueS3PrefixDeletions(tx, offloadedDocumentS3Prefixes(docs));
    await tx
      .delete(transmittedDocuments)
      .where(and(eq(transmittedDocuments.id, documentId), eq(transmittedDocuments.teamId, teamId)));
  });
}

export async function deleteTransmittedDocuments(
  teamId: string,
  documentIds: string[],
  companyIds?: string[]
): Promise<void> {
  const uniqueDocumentIds = [...new Set(documentIds)];

  if (uniqueDocumentIds.length === 0) {
    return;
  }

  // A document of a company out of reach counts as not found, so nothing is deleted
  const existingDocuments = await db
    .select(offloadedDocumentSelect)
    .from(transmittedDocuments)
    .where(
      and(
        eq(transmittedDocuments.teamId, teamId),
        inArray(transmittedDocuments.id, uniqueDocumentIds),
        ...withinCompanies(companyIds)
      )
    );

  if (existingDocuments.length !== uniqueDocumentIds.length) {
    throw new Error("Document not found");
  }

  await db.transaction(async (tx) => {
    await enqueueS3PrefixDeletions(
      tx,
      offloadedDocumentS3Prefixes(existingDocuments)
    );
    await tx
      .delete(transmittedDocuments)
      .where(
        and(
          eq(transmittedDocuments.teamId, teamId),
          inArray(transmittedDocuments.id, uniqueDocumentIds)
        )
      );
  });
}

export async function deleteAllTransmittedDocuments(
  teamId: string
): Promise<void> {
  // All of the team's document objects live under the team's prefix, so one
  // queue row covers them all — no need to enumerate offloaded documents.
  await db.transaction(async (tx) => {
    await enqueueS3PrefixDeletions(tx, [teamDocumentsS3Prefix(teamId)]);
    await tx
      .delete(transmittedDocuments)
      .where(eq(transmittedDocuments.teamId, teamId));
  });
}

export async function getInbox(
  teamId: string,
  companyIds?: string[]
): Promise<InboxTransmittedDocument[]> {
  // Build the where clause
  const whereClause = [
    eq(transmittedDocuments.teamId, teamId),
    eq(transmittedDocuments.direction, "incoming"),
    isNull(transmittedDocuments.readAt),
    ...withinCompanies(companyIds),
  ];

  const documents = await db
    .select({
      id: transmittedDocuments.id,
      teamId: transmittedDocuments.teamId,
      companyId: transmittedDocuments.companyId,
      direction: transmittedDocuments.direction,
      senderId: transmittedDocuments.senderId,
      receiverId: transmittedDocuments.receiverId,
      docTypeId: transmittedDocuments.docTypeId,
      processId: transmittedDocuments.processId,
      countryC1: transmittedDocuments.countryC1,
      readAt: transmittedDocuments.readAt,
      createdAt: transmittedDocuments.createdAt,
      updatedAt: transmittedDocuments.updatedAt,
      type: transmittedDocuments.type,
      sentOverPeppol: transmittedDocuments.sentOverPeppol,
      sentOverEmail: transmittedDocuments.sentOverEmail,
      emailRecipients: transmittedDocuments.emailRecipients,
      validation: transmittedDocuments.validation,
      peppolMessageId: transmittedDocuments.peppolMessageId,
      peppolConversationId: transmittedDocuments.peppolConversationId,
      receivedPeppolSignalMessage: transmittedDocuments.receivedPeppolSignalMessage,
      envelopeId: transmittedDocuments.envelopeId,
    })
    .from(transmittedDocuments)
    .where(and(...whereClause))
    .orderBy(desc(transmittedDocuments.createdAt));

  const documentIds = documents.map((doc) => doc.id);
  const documentLabelsMap = await getLabelsForDocuments(documentIds);

  const documentsWithLabels = documents.map((doc) => ({
    ...doc,
    labels: documentLabelsMap.get(doc.id) || [],
  }));

  return documentsWithLabels;
}

export async function markAsRead(teamId: string, documentId: string, read: boolean = true): Promise<void> {
  await markDocumentsAsRead(teamId, [documentId], read);
}

export async function markDocumentsAsRead(
  teamId: string,
  documentIds: string[],
  read: boolean = true,
  companyIds?: string[]
): Promise<void> {
  const uniqueDocumentIds = [...new Set(documentIds)];

  if (uniqueDocumentIds.length === 0) {
    return;
  }

  // A document of a company out of reach counts as not found, so nothing is changed
  const existingDocuments = await db
    .select({ id: transmittedDocuments.id })
    .from(transmittedDocuments)
    .where(
      and(
        eq(transmittedDocuments.teamId, teamId),
        inArray(transmittedDocuments.id, uniqueDocumentIds),
        ...withinCompanies(companyIds)
      )
    );

  if (existingDocuments.length !== uniqueDocumentIds.length) {
    throw new Error("Document not found");
  }

  await db
    .update(transmittedDocuments)
    .set({
      readAt: read ? new Date() : null,
    })
    .where(
      and(
        eq(transmittedDocuments.teamId, teamId),
        inArray(transmittedDocuments.id, uniqueDocumentIds)
      )
    );
}

export async function getTransmittedDocument(
  teamId: string,
  documentId: string
): Promise<PublicTransmittedDocumentWithLabels | null> {
  const document = await db
    .select(publicTransmittedDocumentSelect)
    .from(transmittedDocuments)
    .where(
      and(
        eq(transmittedDocuments.id, documentId),
        eq(transmittedDocuments.teamId, teamId)
      )
    )
    .limit(1);

  if (!document[0]) {
    return null;
  }

  const documentLabelsMap = await getLabelsForDocuments([documentId]);

  return {
    ...document[0],
    labels: documentLabelsMap.get(documentId) || [],
  };
}

/** The company a team's document belongs to, for checking that a credential limited to some companies reaches it. */
export async function getTransmittedDocumentCompanyId(teamId: string, documentId: string): Promise<string | undefined> {
  return await db
    .select({ companyId: transmittedDocuments.companyId })
    .from(transmittedDocuments)
    .where(and(eq(transmittedDocuments.id, documentId), eq(transmittedDocuments.teamId, teamId)))
    .then((rows) => rows[0]?.companyId);
}

/** The team a document belongs to, for finding the team a request acts in. */
export async function getTransmittedDocumentTeamId(documentId: string): Promise<string | undefined> {
  return await db
    .select({ teamId: transmittedDocuments.teamId })
    .from(transmittedDocuments)
    .where(eq(transmittedDocuments.id, documentId))
    .then((rows) => rows[0]?.teamId);
}

export async function getAllTransmittedDocumentsInRange(
  teamId: string,
  from: Date,
  to: Date,
  direction?: "incoming" | "outgoing",
  companyIds?: string[]
): Promise<PublicTransmittedDocumentWithLabels[]> {
  const whereClause = [
    eq(transmittedDocuments.teamId, teamId),
    gte(transmittedDocuments.createdAt, from),
    lt(transmittedDocuments.createdAt, to),
    ...withinCompanies(companyIds),
  ];

  if (direction) {
    whereClause.push(eq(transmittedDocuments.direction, direction));
  }

  const documents = await db
    .select(publicTransmittedDocumentSelect)
    .from(transmittedDocuments)
    .where(and(...whereClause))
    .orderBy(desc(transmittedDocuments.createdAt));

  const documentIds = documents.map((doc) => doc.id);
  const documentLabelsMap = await getLabelsForDocuments(documentIds);

  return documents.map((doc) => ({
    ...doc,
    labels: documentLabelsMap.get(doc.id) || [],
  }));
}

/**
 * The document a filing was recorded as, by the reference the filing service gave
 * it. Used to answer a retried report with the document filed the first time, and to
 * compare that report with the one being submitted now.
 */
export async function findOutgoingDocumentByExternalReference(
  companyId: string,
  externalReferenceId: string,
): Promise<{ id: string; parsed: unknown } | undefined> {
  return await db
    .select({ id: transmittedDocuments.id, parsed: transmittedDocuments.parsed })
    .from(transmittedDocuments)
    .where(
      and(
        eq(transmittedDocuments.companyId, companyId),
        eq(transmittedDocuments.direction, "outgoing"),
        eq(transmittedDocuments.externalReferenceId, externalReferenceId),
      ),
    )
    .limit(1)
    .then((rows) => rows[0]);
}
