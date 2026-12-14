import { useOnboardingSteps, type OnboardingStep } from "@core/lib/onboarding-store";
import { useUserStore } from "@core/lib/user-store";
import type { Overview } from "@peppol/api/overview";
import { getCompanyVerificationState } from "@peppol/components/companies/peppol-status";
import type { FailedRuleDeliveries, WebhookHealth } from "@peppol/components/overview/use-overview-health";
import { getPlayground } from "@peppol/lib/client/playgrounds";
import { rc } from "@recommand/lib/client";
import { useCallback, useEffect, useMemo, useState } from "react";

const overviewClient = rc<Overview>("peppol");

/**
 * The steps that follow sign-up, on the overview only: the sign-up flow does
 * not ask for them. Each is done once the team has what it asks for, or once
 * the user skips it; a skip is kept as a completed onboarding step of the team.
 */
/** The sign-up step that adds the first company, which can be put off ("Set up later"). */
export const COMPANY_SIGN_UP_STEP = "peppol.company";

export const OVERVIEW_ONBOARDING_STEPS = {
  VERIFICATION: "overview.verification",
  API_KEY: "overview.api-key",
  TEST_DOCUMENT: "overview.test-document",
  WEBHOOK_RULE: "overview.webhook-rule",
} as const;

export type OnboardingVerificationStatus = "opened" | "idVerificationRequested" | "inReview" | "verified" | "rejected" | "error";

export type OnboardingCompany = {
  id: string;
  name: string;
  country: string;
  enterpriseNumber: string | null;
  vatNumber: string | null;
  isVerified: boolean;
  verification: { status: OnboardingVerificationStatus; startedAt: string } | null;
};

export type OverviewOnboardingState = {
  isPlayground: boolean;
  /** The sign-up steps the checklist lists as done. */
  signUpSteps: OnboardingStep[];
  companies: OnboardingCompany[];
  /**
   * The company to verify while the verify step is open: of those that still have
   * to be verified, the one furthest along. One verified company completes the step.
   */
  companyToVerify: OnboardingCompany | null;
  /** The verified company the done step names, if any. */
  verifiedCompany: OnboardingCompany | null;
  /** The companies that still have to be verified. */
  unverifiedCompanies: OnboardingCompany[];
  /** The user's API keys in the team, or null when the user may not see them. */
  apiKeys: number | null;
  /** Webhook endpoints in the team's enabled rules, or null when the user may not see the rules. */
  webhooks: number | null;
  /** Failed rule deliveries of the last 30 days; none when the user may not see the rules. */
  failedRuleDeliveries: FailedRuleDeliveries;
  /** The team sent or received a document: it is past onboarding. */
  hasDocument: boolean;
  /** The user sent a document from one of their playgrounds; on a playground's own overview, always false. */
  hasSentPlaygroundDocument: boolean;
  playgroundTeamId: string | null;
  skipped: Set<string>;
  done: { verification: boolean; apiKey: boolean; testDocument: boolean; webhookRule: boolean };
  /**
   * The overview shows the dashboard: the team has a document, or every step
   * is done or skipped. This is decided for the team, so every member of an
   * active team sees the dashboard, whatever keys they hold or steps they skipped.
   */
  isComplete: boolean;
  /** The user may not see this team's documents, so the overview has nothing to show. */
  isDocumentAccessDenied: boolean;
  /** The state could not be loaded: it counts as complete and lists no companies. */
  hasFailed: boolean;
};

/**
 * Where the team stands in getting to its first delivered document. Null while
 * loading; when the state cannot be loaded, it counts as complete, so the
 * dashboard shows rather than an empty checklist.
 */
export function useOverviewOnboarding(teamId: string): {
  state: OverviewOnboardingState | null;
  reload: () => void;
} {
  const signUpRegistry = useOnboardingSteps();
  const completedSteps = useUserStore((store) => store.completedOnboardingSteps);
  const [revision, setRevision] = useState(0);
  const [facts, setFacts] = useState<{
    teamId: string;
    failed: boolean;
    isDocumentAccessDenied: boolean;
    isPlayground: boolean;
    apiKeys: number | null;
    verificationSettings: Pick<Parameters<typeof getCompanyVerificationState>[1], "verificationRequirements" | "useTestNetwork">;
    webhookHealth: WebhookHealth | null;
    failedRuleDeliveries: FailedRuleDeliveries | null;
    hasDocument: boolean;
    hasSentPlaygroundDocument: boolean;
    playgroundTeamId: string | null;
    companies: OnboardingCompany[];
  } | null>(null);

  const reload = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    (async () => {
      // One call holds the team's settings, API keys and webhook health too.
      const onboarding = await (async () => {
        try {
          const response = await overviewClient[":teamId"]["overview"]["onboarding"].$get({ param: { teamId } });
          if (response.status === 403) return "denied" as const;
          const json = await response.json();
          return json.success ? json.onboarding : null;
        } catch {
          return null;
        }
      })();
      if (cancelled) return;
      if (!onboarding || onboarding === "denied") {
        // Whether the team is a playground still decides the quota card.
        const playground = await getPlayground(teamId).catch(() => null);
        if (cancelled) return;
        setFacts({
          teamId,
          failed: true,
          isDocumentAccessDenied: onboarding === "denied",
          isPlayground: playground?.isPlayground ?? false,
          apiKeys: null,
          verificationSettings: { verificationRequirements: null, useTestNetwork: false },
          webhookHealth: null,
          failedRuleDeliveries: null,
          hasDocument: false,
          hasSentPlaygroundDocument: false,
          playgroundTeamId: null,
          companies: [],
        });
        return;
      }
      setFacts({
        teamId,
        failed: false,
        isDocumentAccessDenied: false,
        isPlayground: onboarding.team.isPlayground,
        apiKeys: onboarding.apiKeys,
        verificationSettings: {
          verificationRequirements: onboarding.team.verificationRequirements,
          useTestNetwork: onboarding.team.useTestNetwork,
        },
        webhookHealth: onboarding.webhookHealth,
        failedRuleDeliveries: onboarding.failedRuleDeliveries,
        hasDocument: onboarding.hasDocument,
        hasSentPlaygroundDocument: onboarding.hasSentPlaygroundDocument,
        playgroundTeamId: onboarding.playgroundTeamId,
        companies: onboarding.companies,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [teamId, revision]);

  const state = useMemo((): OverviewOnboardingState | null => {
    if (!facts || facts.teamId !== teamId) return null;

    const skipped = new Set(
      completedSteps.filter((step) => step.teamId === teamId).map((step) => step.stepId)
    );
    const signUpSteps = signUpRegistry.filter(
      (step) =>
        step.scope === "team" && !step.checklist?.hidden && !(facts.isPlayground && step.checklist?.hiddenInPlayground)
    );
    const unverifiedCompanies = facts.companies.filter(
      (company) =>
        getCompanyVerificationState(
          { country: company.country as Parameters<typeof getCompanyVerificationState>[0]["country"], isVerified: company.isVerified },
          facts.verificationSettings
        ).required
    );
    const verifiedCompany = facts.companies.find((company) => company.isVerified) ?? null;
    const companyToVerify = verifiedCompany
      ? null
      : (unverifiedCompanies.find((company) => company.verification?.status === "inReview") ??
        unverifiedCompanies.find((company) => company.verification !== null) ??
        unverifiedCompanies[0] ??
        null);
    const webhooks = facts.webhookHealth?.webhooks ?? null;
    const done = {
      verification: companyToVerify === null || skipped.has(OVERVIEW_ONBOARDING_STEPS.VERIFICATION),
      apiKey: facts.apiKeys === null || facts.apiKeys > 0 || skipped.has(OVERVIEW_ONBOARDING_STEPS.API_KEY),
      // A production team tries sending in any of the user's playgrounds. A playground
      // is where that test happens, so only a document of its own counts there.
      testDocument:
        facts.hasDocument ||
        (!facts.isPlayground && facts.hasSentPlaygroundDocument) ||
        skipped.has(OVERVIEW_ONBOARDING_STEPS.TEST_DOCUMENT),
      webhookRule: webhooks === null || webhooks > 0 || skipped.has(OVERVIEW_ONBOARDING_STEPS.WEBHOOK_RULE),
    };

    return {
      isPlayground: facts.isPlayground,
      signUpSteps,
      companies: facts.companies,
      companyToVerify,
      verifiedCompany,
      unverifiedCompanies,
      apiKeys: facts.apiKeys,
      webhooks,
      failedRuleDeliveries: facts.failedRuleDeliveries ?? { total: 0, first: [], since: new Date().toISOString() },
      hasDocument: facts.hasDocument,
      hasSentPlaygroundDocument: !facts.isPlayground && facts.hasSentPlaygroundDocument,
      playgroundTeamId: facts.playgroundTeamId,
      skipped,
      done,
      isComplete:
        facts.failed ||
        facts.hasDocument ||
        (facts.companies.length > 0 && done.verification && done.apiKey && done.testDocument && done.webhookRule),
      isDocumentAccessDenied: facts.isDocumentAccessDenied,
      hasFailed: facts.failed,
    };
  }, [facts, teamId, completedSteps, signUpRegistry]);

  return { state, reload };
}
