import { db } from "@recommand/db";
import { teamMembers } from "@core/db/schema";
import { companies, companyVerificationLog, teamExtensions, transmittedDocuments } from "@peppol/db/schema";
import { and, asc, desc, eq, inArray, isNull, sql, type SQLWrapper } from "drizzle-orm";

/**
 * What the overview's checklist needs to know about a team that is still
 * getting to its first delivered document: whether it sent one, whether the
 * user tried sending from a playground, and where its companies' verifications
 * stand.
 */

export type OnboardingCompany = {
  id: string;
  name: string;
  country: (typeof companies.$inferSelect)["country"];
  enterpriseNumber: string | null;
  vatNumber: string | null;
  isVerified: boolean;
  /** The company's current verification session, or null when none was started. */
  verification: { status: (typeof companyVerificationLog.$inferSelect)["status"]; startedAt: Date } | null;
};

export type OverviewOnboarding = {
  /** The team sent or received at least one document: it is past onboarding. */
  hasDocument: boolean;
  /** A playground team of the user, to try sending in, or null when the user has none. */
  playgroundTeamId: string | null;
  /** The user sent a document from one of their playground teams. */
  hasSentPlaygroundDocument: boolean;
  companies: OnboardingCompany[];
};

/**
 * Whether a team has any document. The (team_id, created_at) index answers
 * this with its first entry, however many documents the team has.
 */
function documentExists(teamId: SQLWrapper | string) {
  return sql<boolean>`exists (
    select 1 from ${transmittedDocuments} where ${transmittedDocuments.teamId} = ${teamId}
  )`;
}

/**
 * Whether a playground team sent a document. Playground teams hold few
 * documents, so filtering them on direction stays cheap.
 */
function sentDocumentExists(teamId: SQLWrapper | string) {
  return sql<boolean>`exists (
    select 1 from ${transmittedDocuments}
    where ${transmittedDocuments.teamId} = ${teamId} and ${transmittedDocuments.direction} = 'outgoing'
  )`;
}

/**
 * The playground fields describe the user's other teams, so they are only
 * filled in for a signed-in user (`userId`); an API key or app gets none.
 */
export async function getOverviewOnboarding(teamId: string, userId: string | null): Promise<OverviewOnboarding> {
  const [teamResult, playgrounds, teamCompanies] = await Promise.all([
    db.execute<{ has_document: boolean }>(sql`select ${documentExists(teamId)} as has_document`),
    userId
      ? db
          .select({ teamId: teamExtensions.id, hasSentDocument: sentDocumentExists(teamExtensions.id) })
          .from(teamExtensions)
          .innerJoin(teamMembers, eq(teamMembers.teamId, teamExtensions.id))
          .where(and(eq(teamMembers.userId, userId), eq(teamExtensions.isPlayground, true)))
          .orderBy(asc(teamExtensions.id))
      : Promise.resolve([]),
    db
      .select({
        id: companies.id,
        name: companies.name,
        country: companies.country,
        enterpriseNumber: companies.enterpriseNumber,
        vatNumber: companies.vatNumber,
        isVerified: companies.isVerified,
      })
      .from(companies)
      .where(eq(companies.teamId, teamId))
      .orderBy(asc(companies.createdAt)),
  ]);

  // Each company's latest session that support did not withdraw.
  const sessions = teamCompanies.length
    ? await db
        .selectDistinctOn([companyVerificationLog.companyId], {
          companyId: companyVerificationLog.companyId,
          status: companyVerificationLog.status,
          startedAt: companyVerificationLog.createdAt,
        })
        .from(companyVerificationLog)
        .where(
          and(
            inArray(
              companyVerificationLog.companyId,
              teamCompanies.map((company) => company.id)
            ),
            isNull(companyVerificationLog.withdrawal)
          )
        )
        .orderBy(companyVerificationLog.companyId, desc(companyVerificationLog.createdAt))
    : [];
  const sessionByCompany = new Map(sessions.map((session) => [session.companyId, session]));

  const sentFrom = playgrounds.find((playground) => playground.hasSentDocument);
  return {
    hasDocument: teamResult.rows[0]?.has_document ?? false,
    playgroundTeamId: (sentFrom ?? playgrounds[0])?.teamId ?? null,
    hasSentPlaygroundDocument: sentFrom !== undefined,
    companies: teamCompanies.map((company) => {
      const session = sessionByCompany.get(company.id);
      return {
        ...company,
        verification: session ? { status: session.status, startedAt: session.startedAt } : null,
      };
    }),
  };
}
