import { db } from "@recommand/db";
import { documentDeliveries, transmittedDocuments } from "@peppol/db/schema";
import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { DeliveryStatus } from "@peppol/data/deliveries/model";

/**
 * Document counts for a team over a period: how many documents it sent and received,
 * the same counts for the period of equal length right before it, where the outgoing
 * documents' deliveries stand, and the counts per calendar day.
 *
 * A document counts in the period it was created in. Its delivery status is failed
 * when any of its deliveries failed, as "Needs attention" counts it, even when another
 * channel such as an email fallback arrived; otherwise delivered when one delivery
 * arrived, pending while any is still open, and none without deliveries.
 */

export type DocumentStatsOptions = {
  /** Only documents of these companies. All of the team's companies when absent. */
  companyIds?: string[];
  /** Start of the period, inclusive. */
  from: Date;
  /** End of the period, exclusive. */
  to: Date;
  /** IANA time zone the period is split into calendar days in. */
  timeZone: string;
};

export type DeliveryStatusCounts = Record<DeliveryStatus | "none", number>;

export type DocumentStatsDay = {
  /** Calendar day in the requested time zone, as YYYY-MM-DD. */
  date: string;
  sent: number;
  received: number;
  /** Documents sent that day with at least one failed delivery. */
  failed: number;
};

export type DocumentStats = {
  period: { from: Date; to: Date };
  previousPeriod: { from: Date; to: Date };
  sent: number;
  received: number;
  previous: { sent: number; received: number };
  /** Outgoing documents of the period by their delivery status, as the module comment describes. */
  deliveryStatus: DeliveryStatusCounts;
  days: DocumentStatsDay[];
};

/** One group of documents as the query returns it. */
export type DocumentStatsRow = {
  inPeriod: boolean;
  date: string;
  direction: "incoming" | "outgoing";
  deliveryStatus: DeliveryStatus | null;
  count: number;
};

/** The longest period one request may cover, so that one request cannot scan a team's whole history. */
export const MAX_STATS_PERIOD_DAYS = 366;

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The period of equal length that ends where [from, to) starts. */
export function previousPeriodOf(from: Date, to: Date): { from: Date; to: Date } {
  return { from: new Date(from.getTime() - (to.getTime() - from.getTime())), to: from };
}

export async function getDocumentStats(
  teamId: string,
  options: DocumentStatsOptions
): Promise<DocumentStats> {
  const { companyIds, from, to, timeZone } = options;
  const previousPeriod = previousPeriodOf(from, to);

  // Each document's summarised delivery status, worked out per document so that a
  // document with several deliveries is counted once. The document's id is written
  // with its table name: unqualified, it would name the delivery's own id inside the
  // subquery.
  // Only the outgoing documents of the period need one: the previous period only
  // counts, and incoming documents have no deliveries of ours.
  const inPeriod = sql<boolean>`${transmittedDocuments.createdAt} >= ${from}`;
  const deliveryStatus = sql<DeliveryStatus | null>`case when ${inPeriod} and ${transmittedDocuments.direction} = 'outgoing' then (
    select case
      when count(*) = 0 then null
      when bool_or(${documentDeliveries.status} = 'failed') then 'failed'
      when bool_or(${documentDeliveries.status} = 'delivered') then 'delivered'
      else 'pending'
    end
    from ${documentDeliveries}
    where ${documentDeliveries.transmittedDocumentId} = ${transmittedDocuments}.${sql.identifier(transmittedDocuments.id.name)}
  ) end`;
  const date = sql<string>`to_char((${transmittedDocuments.createdAt} at time zone ${timeZone})::date, 'YYYY-MM-DD')`;

  // One pass over both periods, grouped by period, day, direction and delivery
  // status: a few hundred rows at most, which are added up below.
  const rows = await db
    .select({
      inPeriod: inPeriod.as("in_period"),
      date: date.as("date"),
      direction: transmittedDocuments.direction,
      deliveryStatus: deliveryStatus.as("delivery_status"),
      count: sql<number>`count(*)::int`.as("count"),
    })
    .from(transmittedDocuments)
    .where(
      and(
        eq(transmittedDocuments.teamId, teamId),
        // An empty list is a credential that reaches no company, which counts nothing, not the whole team
        companyIds ? inArray(transmittedDocuments.companyId, companyIds) : undefined,
        gte(transmittedDocuments.createdAt, previousPeriod.from),
        lt(transmittedDocuments.createdAt, to)
      )
    )
    .groupBy(sql`1`, sql`2`, sql`3`, sql`4`);

  return summarizeDocumentStats(rows, { from, to, timeZone });
}

/**
 * Adds the grouped rows up into the stats, with an entry for every day of the period,
 * including days without documents, so that a chart gets one bar per day.
 */
export function summarizeDocumentStats(
  rows: DocumentStatsRow[],
  period: { from: Date; to: Date; timeZone: string }
): DocumentStats {
  const days = new Map<string, DocumentStatsDay>(
    calendarDays(period.from, period.to, period.timeZone).map((date) => [
      date,
      { date, sent: 0, received: 0, failed: 0 },
    ])
  );
  const stats: DocumentStats = {
    period: { from: period.from, to: period.to },
    previousPeriod: previousPeriodOf(period.from, period.to),
    sent: 0,
    received: 0,
    previous: { sent: 0, received: 0 },
    deliveryStatus: { delivered: 0, failed: 0, pending: 0, none: 0 },
    days: [],
  };

  for (const row of rows) {
    const count = Number(row.count);
    const outgoing = row.direction === "outgoing";
    if (!row.inPeriod) {
      if (outgoing) stats.previous.sent += count;
      else stats.previous.received += count;
      continue;
    }
    const day = days.get(row.date);
    if (outgoing) {
      stats.sent += count;
      stats.deliveryStatus[row.deliveryStatus ?? "none"] += count;
      if (day) {
        day.sent += count;
        if (row.deliveryStatus === "failed") day.failed += count;
      }
    } else {
      stats.received += count;
      if (day) day.received += count;
    }
  }

  stats.days = [...days.values()];
  return stats;
}

/** The calendar day an instant falls on in a time zone, as YYYY-MM-DD. */
export function calendarDate(instant: Date, timeZone: string): string {
  // en-CA writes a date as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/** Every calendar day that [from, to) touches in a time zone, in order. */
export function calendarDays(from: Date, to: Date, timeZone: string): string[] {
  if (to.getTime() <= from.getTime()) return [];
  const last = calendarDate(new Date(to.getTime() - 1), timeZone);
  const days: string[] = [];
  // Step through the dates themselves rather than adding 24 hours to an instant,
  // which skips or repeats a day around a daylight saving change.
  const cursor = new Date(`${calendarDate(from, timeZone)}T00:00:00Z`);
  for (;;) {
    const date = cursor.toISOString().slice(0, 10);
    days.push(date);
    if (date >= last) break;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}
