import type { ApiKeys } from "@core/api/api-keys";
import { useOnboardingSteps, type OnboardingStep } from "@core/lib/onboarding-store";
import { useUserStore } from "@core/lib/user-store";
import type { Overview } from "@peppol/api/overview";
import { getCompanyVerificationState, useTeamVerificationSettings } from "@peppol/components/companies/peppol-status";
import { type FailingWebhook, useWebhookHealth } from "@peppol/components/overview/use-overview-health";
import { getPlayground } from "@peppol/lib/client/playgrounds";
import { rc } from "@recommand/lib/client";
import { useCallback, useEffect, useMemo, useState } from "react";

const overviewClient = rc<Overview>("peppol");
const apiKeysClient = rc<ApiKeys>("core");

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
  /** The user's API keys in the team, or null when the user may not see them. */
  apiKeys: number | null;
  /** Webhook endpoints in the team's enabled rules, or null when the user may not see the rules. */
  webhooks: number | null;
  failingWebhooks: FailingWebhook[];
  hasSentDocument: boolean;
  hasSentPlaygroundDocument: boolean;
  playgroundTeamId: string | null;
  skipped: Set<string>;
  done: { verification: boolean; apiKey: boolean; testDocument: boolean; webhookRule: boolean };
  /** Every step is done or skipped: the overview shows the dashboard. */
  isComplete: boolean;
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
  const verificationSettings = useTeamVerificationSettings();
  const webhookHealth = useWebhookHealth(teamId);
  const [revision, setRevision] = useState(0);
  const [facts, setFacts] = useState<{
    teamId: string;
    failed: boolean;
    isPlayground: boolean;
    apiKeys: number | null;
    hasSentDocument: boolean;
    hasSentPlaygroundDocument: boolean;
    playgroundTeamId: string | null;
    companies: OnboardingCompany[];
  } | null>(null);

  const reload = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    (async () => {
      const [onboarding, apiKeys, playground] = await Promise.all([
        (async () => {
          try {
            const response = await overviewClient[":teamId"]["overview"]["onboarding"].$get({ param: { teamId } });
            const json = await response.json();
            return json.success ? json.onboarding : null;
          } catch {
            return null;
          }
        })(),
        (async () => {
          try {
            const response = await apiKeysClient[":teamId"]["api-keys"].$get({ param: { teamId } });
            const json = await response.json();
            return json.success ? json.apiKeys : null;
          } catch {
            return null;
          }
        })(),
        getPlayground(teamId).catch(() => null),
      ]);
      if (cancelled) return;
      if (!onboarding) {
        setFacts({
          teamId,
          failed: true,
          isPlayground: false,
          apiKeys: null,
          hasSentDocument: false,
          hasSentPlaygroundDocument: false,
          playgroundTeamId: null,
          companies: [],
        });
        return;
      }
      const now = Date.now();
      setFacts({
        teamId,
        failed: false,
        isPlayground: playground?.isPlayground ?? false,
        apiKeys: apiKeys
          ? apiKeys.filter((key) => !key.expiresAt || new Date(key.expiresAt).getTime() > now).length
          : null,
        hasSentDocument: onboarding.hasSentDocument,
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
    if (!facts || facts.teamId !== teamId || !verificationSettings.isLoaded || webhookHealth.isLoading) return null;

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
          verificationSettings
        ).required
    );
    const verifiedCompany = facts.companies.find((company) => company.isVerified) ?? null;
    const companyToVerify = verifiedCompany
      ? null
      : (unverifiedCompanies.find((company) => company.verification?.status === "inReview") ??
        unverifiedCompanies.find((company) => company.verification !== null) ??
        unverifiedCompanies[0] ??
        null);
    const webhooks = webhookHealth.health?.webhooks ?? null;
    const done = {
      verification: companyToVerify === null || skipped.has(OVERVIEW_ONBOARDING_STEPS.VERIFICATION),
      apiKey: facts.apiKeys === null || facts.apiKeys > 0 || skipped.has(OVERVIEW_ONBOARDING_STEPS.API_KEY),
      testDocument:
        facts.hasSentDocument || facts.hasSentPlaygroundDocument || skipped.has(OVERVIEW_ONBOARDING_STEPS.TEST_DOCUMENT),
      webhookRule: webhooks === null || webhooks > 0 || skipped.has(OVERVIEW_ONBOARDING_STEPS.WEBHOOK_RULE),
    };

    return {
      isPlayground: facts.isPlayground,
      signUpSteps,
      companies: facts.companies,
      companyToVerify,
      verifiedCompany,
      apiKeys: facts.apiKeys,
      webhooks,
      failingWebhooks: webhookHealth.health?.failing ?? [],
      hasSentDocument: facts.hasSentDocument,
      hasSentPlaygroundDocument: facts.hasSentPlaygroundDocument,
      playgroundTeamId: facts.playgroundTeamId,
      skipped,
      done,
      isComplete:
        facts.failed ||
        (facts.companies.length > 0 && done.verification && done.apiKey && done.testDocument && done.webhookRule),
    };
  }, [facts, teamId, verificationSettings, webhookHealth, completedSteps, signUpRegistry]);

  return { state, reload };
}
