import { db } from "@recommand/db";
import {
  companies,
  documentDeliveries,
  frReportingDeclarants,
  frReportingSubmissions,
  transmittedDocuments,
} from "@peppol/db/schema";
import { and, count, eq, gte, inArray, sql } from "drizzle-orm";

/**
 * How a team's sending is going: its recent Peppol deliveries and today's French
 * e-reporting filings. Both are read through the team's documents of the window
 * (peppol_transmitted_documents_team_created_at_idx), never through all of the
 * team's deliveries or filings.
 */

/** How far back the Peppol deliveries are counted. */
export const PEPPOL_HEALTH_WINDOW_MS = 24 * 60 * 60 * 1000;

export type PeppolNetworkHealth = {
  /** Peppol deliveries of the documents sent in the window. */
  deliveries: number;
  delivered: number;
  pending: number;
  failed: number;
  /** Failed because the receiving access point could not be reached. */
  transportFailures: number;
};

export type FrenchReportingHealth = {
  /** Companies registered as declarants for French e-reporting. */
  declarants: number;
  /** Reports filed today, in the given time zone, by where they stand. */
  today: { total: number; filed: number; pending: number; rejected: number };
};

export type IntegrationHealth = {
  peppol: PeppolNetworkHealth;
  frenchReporting: FrenchReportingHealth;
};

export async function getIntegrationHealth(
  teamId: string,
  options: { companyIds?: string[]; timeZone: string; now?: Date }
): Promise<IntegrationHealth> {
  const now = options.now ?? new Date();
  const companyFilter = (column: Parameters<typeof inArray>[0]) =>
    options.companyIds && options.companyIds.length > 0 ? inArray(column, options.companyIds) : undefined;

  const [peppol] = await db
    .select({
      deliveries: count(),
      delivered: sql<number>`count(*) filter (where ${documentDeliveries.status} = 'delivered')::int`,
      pending: sql<number>`count(*) filter (where ${documentDeliveries.status} = 'pending')::int`,
      failed: sql<number>`count(*) filter (where ${documentDeliveries.status} = 'failed')::int`,
      transportFailures: sql<number>`count(*) filter (where ${documentDeliveries.status} = 'failed' and ${documentDeliveries.failureCategory} = 'transport')::int`,
    })
    .from(transmittedDocuments)
    .innerJoin(documentDeliveries, eq(documentDeliveries.transmittedDocumentId, transmittedDocuments.id))
    .where(
      and(
        eq(transmittedDocuments.teamId, teamId),
        companyFilter(transmittedDocuments.companyId),
        gte(transmittedDocuments.createdAt, new Date(now.getTime() - PEPPOL_HEALTH_WINDOW_MS)),
        eq(documentDeliveries.channel, "peppol")
      )
    );

  // The start of today in the viewer's time zone.
  const startOfToday = sql`(date_trunc('day', ${now.toISOString()}::timestamptz at time zone ${options.timeZone}) at time zone ${options.timeZone})`;
  const [filings] = await db
    .select({
      total: count(),
      filed: sql<number>`count(*) filter (where ${frReportingSubmissions.reportingStatus} in ('filed', 'filed_rectificative'))::int`,
      pending: sql<number>`count(*) filter (where ${frReportingSubmissions.reportingStatus} in ('accepted', 'pending_rectificative'))::int`,
      rejected: sql<number>`count(*) filter (where ${frReportingSubmissions.reportingStatus} = 'rejected')::int`,
    })
    .from(transmittedDocuments)
    .innerJoin(frReportingSubmissions, eq(frReportingSubmissions.transmittedDocumentId, transmittedDocuments.id))
    .where(
      and(
        eq(transmittedDocuments.teamId, teamId),
        companyFilter(transmittedDocuments.companyId),
        gte(transmittedDocuments.createdAt, startOfToday)
      )
    );

  const [declarants] = await db
    .select({ count: count() })
    .from(frReportingDeclarants)
    .innerJoin(companies, eq(companies.id, frReportingDeclarants.companyId))
    .where(
      and(
        eq(companies.teamId, teamId),
        companyFilter(companies.id),
        eq(frReportingDeclarants.enabled, true),
        eq(frReportingDeclarants.state, "registered")
      )
    );

  return {
    peppol: {
      deliveries: peppol?.deliveries ?? 0,
      delivered: peppol?.delivered ?? 0,
      pending: peppol?.pending ?? 0,
      failed: peppol?.failed ?? 0,
      transportFailures: peppol?.transportFailures ?? 0,
    },
    frenchReporting: {
      declarants: declarants?.count ?? 0,
      today: {
        total: filings?.total ?? 0,
        filed: filings?.filed ?? 0,
        pending: filings?.pending ?? 0,
        rejected: filings?.rejected ?? 0,
      },
    },
  };
}
