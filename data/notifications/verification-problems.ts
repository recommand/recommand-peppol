import { notifyTeam, registerNotificationKind } from "@core/data/notifications";
import type { Tx } from "@core/data/rules/db";
import type { NotificationContent, NotificationRecord, NotificationRenderContext } from "@core/lib/notifications/types";
import { formatNumber } from "@core/lib/number-format";
import type { TranslationFunction } from "@core/lib/translations";
import { getCurrentVerificationSession, VERIFICATION_REVOKED_MESSAGE } from "@peppol/data/current-verification-session";
import { companies, teamExtensions } from "@peppol/db/schema";
import { appUrl } from "@peppol/utils/app-urls";
import { requiresCompanyVerification } from "@peppol/utils/playground";
import { db } from "@recommand/db";
import type { Logger } from "@recommand/lib/logger";
import { Cron } from "croner";
import { and, asc, eq, inArray, isNull, lt, sql } from "drizzle-orm";

export const VERIFICATION_PROBLEM_KIND = "exchange.verification_problem";

/** Whoever adds a company is usually still verifying it, so the others hear about it a day later. */
const UNVERIFIED_AFTER_MS = 24 * 60 * 60 * 1000;

/** Companies per transaction, so a burst doesn't hold its rows for long. */
const BATCH_SIZE = 100;

type VerificationProblemData = { companyName: string } & (
  | { status: "rejected"; reason: string | null }
  | { status: "unverified"; isStarted: boolean }
);
type ProblemCompany = { id: string; name: string; teamId: string };

const notifyMembers = ({ id, teamId }: ProblemCompany, occurrence: string, data: VerificationProblemData, tx: Tx) =>
  notifyTeam({
    data,
    idempotencyKey: `${VERIFICATION_PROBLEM_KIND}:${data.status}:${occurrence}`,
    key: id,
    kind: VERIFICATION_PROBLEM_KIND,
    subject: { id, type: "company" },
    teamId,
    tx,
  });

/** Call it when the check of a company is rejected, in the transaction that records it. */
export async function notifyVerificationRejected(company: ProblemCompany, sessionId: string, reason: string | null, tx: Tx) {
  await notifyMembers(company, sessionId, { companyName: company.name, reason, status: "rejected" }, tx);
}

/** What to say about a company that is not verified, or null when there is nothing for the team to hear. */
async function describeUnverified(company: ProblemCompany, tx: Tx): Promise<VerificationProblemData | null> {
  const session = await getCurrentVerificationSession(company.id, tx);
  // In review there is nothing for the team to do, and an error was told as a registration problem
  if (session?.status === "inReview" || session?.status === "error") return null;
  // A rejected check was told right away. One that ended because the company's numbers changed was not.
  const isRevoked = session?.errorMessage === VERIFICATION_REVOKED_MESSAGE;
  if (session?.status === "rejected" && !isRevoked) return null;

  return { companyName: company.name, isStarted: session !== undefined && !isRevoked, status: "unverified" };
}

/**
 * Tells about the companies that are still not verified a day after they were
 * added. Each company is looked at once, verified or not, so a member who turns
 * the topic on later is not told about it. Returns the number of companies.
 */
export async function notifyUnverifiedCompanies(now = new Date()): Promise<number> {
  let total = 0;
  while (true) {
    const { found, unverified } = await db.transaction(async (tx) => {
      const due = await tx
        .select({
          id: companies.id,
          isVerified: companies.isVerified,
          name: companies.name,
          smpProvider: companies.smpProvider,
          teamId: companies.teamId,
          useTestNetwork: teamExtensions.useTestNetwork,
          verificationRequirements: teamExtensions.verificationRequirements,
        })
        .from(companies)
        .leftJoin(teamExtensions, eq(teamExtensions.id, companies.teamId))
        .where(and(isNull(companies.verificationCheckedAt), lt(companies.createdAt, new Date(now.getTime() - UNVERIFIED_AFTER_MS))))
        .orderBy(asc(companies.createdAt))
        .limit(BATCH_SIZE)
        .for("update", { of: companies, skipLocked: true });
      if (due.length === 0) return { found: 0, unverified: 0 };

      await tx
        .update(companies)
        // The company itself did not change
        .set({ updatedAt: sql`${companies.updatedAt}`, verificationCheckedAt: now })
        .where(inArray(companies.id, due.map((company) => company.id)));
      let count = 0;
      for (const company of due) {
        const problem = company.isVerified || !requiresCompanyVerification(company) ? null : await describeUnverified(company, tx);
        if (problem) {
          await notifyMembers(company, company.id, problem, tx);
          count += 1;
        }
      }

      return { found: due.length, unverified: count };
    });
    total += unverified;
    if (found < BATCH_SIZE) return total;
  }
}

const explainVerificationProblem = (t: TranslationFunction, teamName: string) =>
  t`You get this email because you turned on "Companies that need verification" for ${teamName}.`;

function renderVerificationProblem(
  { t, team }: NotificationRenderContext,
  { data, subject }: NotificationRecord<VerificationProblemData>
): NotificationContent {
  const { companyName } = data;
  const shared = {
    explanation: explainVerificationProblem(t, team.name),
    link: { label: t`Open company`, url: appUrl(`/companies/${subject.id}`) },
  };
  if (data.status === "rejected") {
    return {
      ...shared,
      eyebrow: t`Verification rejected`,
      fields: [{ label: t`Company`, value: companyName }, ...(data.reason ? [{ label: t`Reason`, value: data.reason }] : [])],
      summary: t`Open the company to see what is needed and start the verification again.`,
      title: t`The verification of ${companyName} was rejected`,
    };
  }

  return {
    ...shared,
    eyebrow: t`Not verified yet`,
    summary: data.isStarted
      ? t`The company was added a day ago, but its verification is not finished. Open the company to continue it.`
      : t`The company was added a day ago, but its verification was not started. Open the company to start it.`,
    title: t`${companyName} is not verified yet`,
  };
}

const renderVerificationProblems = async (
  { language, t, team }: NotificationRenderContext,
  problems: NotificationRecord<VerificationProblemData>[]
): Promise<NotificationContent> => ({
  explanation: explainVerificationProblem(t, team.name),
  eyebrow: t`Companies that need verification`,
  link: { label: t`Open the full list`, url: appUrl("/companies?view=attention") },
  title: t`${formatNumber(problems.length, language)} companies need verification`,
});

export function registerVerificationProblemNotifications() {
  registerNotificationKind<VerificationProblemData>({
    defaultChannels: [],
    kind: VERIFICATION_PROBLEM_KIND,
    permission: "exchange.companies.read",
    preferenceScope: "team",
    render: async (context, notification) => renderVerificationProblem(context, notification),
    renderGroup: renderVerificationProblems,
    supportsSummary: true,
    ui: {
      description: "Rejected checks, and companies that are not verified a day after they were added",
      group: "Problems",
      label: "Companies that need verification",
    },
  });
}

export function initializeUnverifiedCompaniesCron(logger: Logger): void {
  if (process.env.RUN_CRON !== "true") {
    return;
  }

  new Cron(
    "20 * * * *",
    {
      name: "peppol.unverified-companies",
      protect: () => logger.warn("Skipping peppol.unverified-companies tick: previous run still running"),
    },
    async () => {
      try {
        await notifyUnverifiedCompanies();
      } catch (error) {
        logger.error(`Could not notify about unverified companies: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  );
}
