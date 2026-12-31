import type { Onboarding } from "@core/api/onboarding";
import { PageTemplate } from "@core/components/page-template";
import { Button, ButtonLink } from "@core/components/ui/button";
import { toast } from "@core/components/ui/sonner";
import { StatusPixel } from "@core/components/ui/status-pixel";
import { useTranslation } from "@core/hooks/use-translation";
import { formatNumber } from "@core/lib/number-format";
import { useUserStore } from "@core/lib/user-store";
import { cn } from "@core/lib/utils";
import type { Overview } from "@peppol/api/overview";
import { CreatePlaygroundDialog } from "@peppol/components/onboarding/create-playground-dialog";
import { DocumentsChart } from "@peppol/components/overview/documents-chart";
import { NeedsAttention } from "@peppol/components/overview/needs-attention";
import { browserTimeZone, DEFAULT_OVERVIEW_PERIOD, overviewPeriodRange } from "@peppol/components/overview/period";
import type { DocumentStatsDay } from "@peppol/data/document-stats";
import { rc } from "@recommand/lib/client";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { ArrowUpRight } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { COMPANY_SIGN_UP_STEP, OVERVIEW_ONBOARDING_STEPS, type OverviewOnboardingState } from "./use-overview-onboarding";
import { VerificationPanel } from "./verification-panel";

const onboardingClient = rc<Onboarding>("core");
const overviewClient = rc<Overview>("peppol");

const QUICKSTART_URL = "https://docs.recommand.eu/docs";

type ChecklistStep = {
  id: string;
  title: string;
  /** What the step asks, while it is open. */
  description?: string;
  /** What the step settled, once done. */
  detail?: ReactNode;
  done: boolean;
  /** The step's button, given whether it is the step to do now. */
  action?: (isCurrent: boolean) => ReactNode;
  /** Shown under the step while it is the one to do now. */
  panel?: ReactNode;
  /** The id under which skipping the step is kept, for a step the team may go without. */
  skipId?: string;
};

/**
 * The overview of a team that has not finished getting to its first delivered
 * document: a checklist of the steps from sign-up to a working integration,
 * next to what the dashboard will show once documents move.
 */
export function OnboardingOverview({ teamId, teamName, state }: { teamId: string; teamName: string; state: OverviewOnboardingState }) {
  const { t, language } = useTranslation();
  const navigate = useNavigate();
  const setActiveTeam = useUserStore((store) => store.setActiveTeam);
  const addCompletedOnboardingStep = useUserStore((store) => store.addCompletedOnboardingStep);

  const skip = async (stepId: string) => {
    try {
      const response = await onboardingClient.onboarding.complete.$post({ json: { stepId, teamId } });
      const json = await response.json();
      if (!json.success) throw new Error(stringifyActionFailure(json.errors));
      addCompletedOnboardingStep(json.completedStep);
    } catch {
      toast.error(t`Failed to skip the step`);
    }
  };

  const number = (value: number) => formatNumber(value, language);
  const countLabel = (count: number, one: string, many: string) => (count === 1 ? one : many);

  const steps: ChecklistStep[] = [
    ...state.signUpSteps.map((step): ChecklistStep => {
      const Detail = step.checklist?.Detail;
      // Signing up lets the user put off adding a company; until there is one, the step is open.
      if (step.id === COMPANY_SIGN_UP_STEP && state.companies.length === 0) {
        return {
          id: step.id,
          title: step.checklist?.title ?? step.title,
          description: t`The legal entity you send and receive Peppol documents for.`,
          done: false,
          action: (isCurrent: boolean) => (
            <ButtonLink size="sm" variant={isCurrent ? "default" : "outline"} render={<Link to="/companies/new" />}>
              {t`Add company`}
            </ButtonLink>
          ),
        };
      }
      return {
        id: step.id,
        title: step.checklist?.title ?? step.title,
        detail: Detail ? <Detail teamId={teamId} /> : undefined,
        done: true,
      };
    }),
    ...(state.companyToVerify && !state.done.verification
      ? [
          {
            id: `verify-${state.companyToVerify.id}`,
            title: t`Verify ${state.companyToVerify.name}`,
            description: t`A director confirms their identity and signs the mandate. Receiving starts after that.`,
            done: false,
            panel: <VerificationPanel teamId={teamId} company={state.companyToVerify} />,
            skipId: OVERVIEW_ONBOARDING_STEPS.VERIFICATION,
          },
        ]
      : state.canEditCompanies && state.companies.length > 0
        ? [
            {
              id: "verify",
              title: state.verifiedCompany
                ? t`Verify ${state.verifiedCompany.name}`
                : state.companyToVerify
                  ? t`Verify ${state.companyToVerify.name}`
                  : state.companies.length === 1
                  ? t`Verify ${state.companies[0].name}`
                  : t`Verify your companies`,
              detail: state.verifiedCompany
                ? t`Verified`
                : state.companyToVerify
                  ? t`Skipped`
                  : t`Not needed for this team`,
              done: true,
            },
          ]
        : []),
    ...(state.apiKeys === null
      ? []
      : [
          {
            id: OVERVIEW_ONBOARDING_STEPS.API_KEY,
            title: t`Create an API key`,
            description: t`Keys belong to the team. You see the secret once.`,
            detail:
              state.apiKeys > 0
                ? countLabel(state.apiKeys, t`1 key`, t`${number(state.apiKeys)} keys`)
                : t`Skipped`,
            done: state.done.apiKey,
            action: (isCurrent: boolean) => (
              <ButtonLink size="sm" variant={isCurrent ? "default" : "outline"} render={<Link to="/api-keys?create=1" />}>
                {t`Create key`}
              </ButtonLink>
            ),
            skipId: OVERVIEW_ONBOARDING_STEPS.API_KEY,
          },
        ]),
    ...(!state.canSendDocuments
      ? []
      : [
          {
            id: OVERVIEW_ONBOARDING_STEPS.TEST_DOCUMENT,
            title: state.isPlayground ? t`Send a test document` : t`Send a test document in the playground`,
            description: state.isPlayground
              ? t`Nothing leaves Recommand: the playground simulates the network, including failures.`
              : t`A playground team simulates the network, including failures.`,
            detail: state.hasSentPlaygroundDocument ? t`Sent from a playground` : t`Skipped`,
            done: state.done.testDocument,
            action: (isCurrent: boolean) => {
              const variant = isCurrent ? "default" : "outline";
              if (state.isPlayground) {
                return (
                  <ButtonLink size="sm" variant={variant} render={<Link to="/send-document" />}>
                    {t`Send document`}
                  </ButtonLink>
                );
              }
              if (state.playgroundTeamId) {
                const playgroundTeamId = state.playgroundTeamId;
                return (
                  <Button
                    size="sm"
                    variant={variant}
                    onClick={() => {
                      setActiveTeam(playgroundTeamId);
                      navigate("/send-document");
                    }}
                  >
                    {t`Open playground`}
                  </Button>
                );
              }
              return <CreatePlaygroundDialog trigger={<Button size="sm" variant={variant}>{t`Create playground`}</Button>} />;
            },
            skipId: OVERVIEW_ONBOARDING_STEPS.TEST_DOCUMENT,
          },
        ]),
    ...(state.webhooks === null
      ? []
      : [
          {
            id: OVERVIEW_ONBOARDING_STEPS.WEBHOOK_RULE,
            title: t`Add a webhook rule`,
            description: t`Get document.received and delivery updates in your system.`,
            detail:
              state.webhooks > 0
                ? countLabel(state.webhooks, t`1 endpoint`, t`${number(state.webhooks)} endpoints`)
                : t`Skipped`,
            done: state.done.webhookRule,
            action: (isCurrent: boolean) => (
              <ButtonLink size="sm" variant={isCurrent ? "default" : "outline"} render={<Link to="/webhooks/new" />}>
                {t`Add rule`}
              </ButtonLink>
            ),
            skipId: OVERVIEW_ONBOARDING_STEPS.WEBHOOK_RULE,
          },
        ]),
  ];

  const doneCount = steps.filter((step) => step.done).length;
  const left = steps.length - doneCount;
  const currentId = steps.find((step) => !step.done)?.id;

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Overview` }]}
      title={t`Welcome`}
      description={
        left === 1
          ? t`${teamName} is set up. One step left before your first document moves.`
          : t`${teamName} is set up. ${number(left)} steps left before your first document moves.`
      }
      controls={
        <ButtonLink variant="outline" render={<a href={QUICKSTART_URL} target="_blank" rel="noreferrer" />}>
          {t`Read the quickstart`}
          <ArrowUpRight className="size-4" />
        </ButtonLink>
      }
    >
      <div className="grid items-start gap-8 xl:grid-cols-[minmax(0,1fr)_25rem]">
        <section className="flex min-w-0 flex-col rounded-lg border px-6 pt-6 pb-2">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold">{t`Get to your first delivered document`}</h2>
            <span className="shrink-0 text-micro font-semibold uppercase tracking-wide text-muted-foreground">
              {t`${number(doneCount)} of ${number(steps.length)} done`}
            </span>
          </div>
          <div className="flex gap-1 pt-2 pb-1" aria-hidden>
            {steps.map((step) => (
              <span key={step.id} className={cn("h-1 grow", step.done ? "bg-primary" : "bg-border")} />
            ))}
          </div>
          <ol className="flex flex-col">
            {steps.map((step) => (
              <ChecklistRow
                key={step.id}
                step={step}
                isCurrent={step.id === currentId}
                onSkip={step.skipId ? () => skip(step.skipId!) : undefined}
              />
            ))}
          </ol>
        </section>

        <div className="flex min-w-0 flex-col gap-4">
          <OnboardingDocumentsCard teamId={teamId} hasDocuments={state.hasDocument} />
          <NeedsAttention
            teamId={teamId}
            companyIds={[]}
            unverifiedCompanies={[]}
            failingWebhooks={state.failingWebhooks}
            emptyText={t`Nothing has failed yet. Delivery problems and unknown outcomes show up here.`}
          />
          {!state.isPlayground && <PlaygroundCard playgroundTeamId={state.playgroundTeamId} />}
        </div>
      </div>
    </PageTemplate>
  );
}

function ChecklistRow({ step, isCurrent, onSkip }: { step: ChecklistStep; isCurrent: boolean; onSkip?: () => Promise<void> }) {
  const { t } = useTranslation();
  const [isSkipping, setIsSkipping] = useState(false);

  return (
    <li className={cn("flex gap-3 border-b last:border-b-0", step.done ? "py-2" : "py-3")}>
      <span className="pt-1">
        <StatusPixel size="lg" shape={step.done ? "filled" : isCurrent ? "half" : "outline"} />
      </span>
      <div className="flex min-w-0 grow flex-col gap-2">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <span
              className={cn(
                step.done
                  ? "text-sm text-muted-foreground line-through decoration-border"
                  : isCurrent
                    ? "text-base font-semibold"
                    : "text-sm"
              )}
            >
              {step.title}
            </span>
            {step.done
              ? step.detail && <span className="text-xs text-muted-foreground">{step.detail}</span>
              : step.description && <span className="text-[13px] leading-5 text-muted-foreground">{step.description}</span>}
          </div>
          {!step.done && (step.action || onSkip) && (
            <div className="flex shrink-0 items-center gap-1">
              {onSkip && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground"
                  disabled={isSkipping}
                  onClick={async () => {
                    setIsSkipping(true);
                    await onSkip();
                    setIsSkipping(false);
                  }}
                >
                  {t`Skip`}
                </Button>
              )}
              {step.action?.(isCurrent)}
            </div>
          )}
        </div>
        {!step.done && isCurrent && step.panel}
      </div>
    </li>
  );
}

// The bars of an empty chart, as the design draws them before the first document.
const PLACEHOLDER_BARS = [18, 30, 24, 40, 12, 10, 34, 46, 38, 26, 14, 12, 42, 52];

function OnboardingDocumentsCard({ teamId, hasDocuments }: { teamId: string; hasDocuments: boolean }) {
  const { t } = useTranslation();
  const [days, setDays] = useState<DocumentStatsDay[] | null>(null);

  useEffect(() => {
    if (!hasDocuments) return;
    let cancelled = false;
    (async () => {
      try {
        const { from, to } = overviewPeriodRange(DEFAULT_OVERVIEW_PERIOD);
        const response = await overviewClient[":teamId"]["overview"]["stats"].$get({
          param: { teamId },
          query: { companyId: [], from, to, timeZone: browserTimeZone() },
        });
        const json = await response.json();
        if (!cancelled) setDays(json.success ? json.stats.days : []);
      } catch {
        if (!cancelled) setDays([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [teamId, hasDocuments]);

  if (hasDocuments) return <DocumentsChart days={days ?? []} isLoading={days === null} />;

  return (
    <section className="flex flex-col gap-3 rounded-lg border px-6 py-5">
      <h2 className="text-base font-semibold">{t`Documents per day`}</h2>
      <div className="flex h-16 items-end justify-between border-b pb-1.5" aria-hidden>
        {PLACEHOLDER_BARS.map((height, index) => (
          <span key={index} className="w-[9px] shrink-0 border border-dashed border-line-strong" style={{ height }} />
        ))}
      </div>
      <p className="text-[13px] leading-5 text-muted-foreground">
        {t`No documents yet. Sent and received documents appear here as soon as the first one moves.`}
      </p>
    </section>
  );
}

function PlaygroundCard({ playgroundTeamId }: { playgroundTeamId: string | null }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const setActiveTeam = useUserStore((store) => store.setActiveTeam);
  // Sidebar tokens, so the card follows whichever theme the app runs with.
  const buttonClassName = "bg-sidebar-primary text-sidebar-primary-foreground hover:bg-sidebar-primary/90";

  return (
    <section className="flex flex-col gap-3 rounded-lg bg-sidebar px-6 py-5">
      <span className="text-micro font-semibold uppercase tracking-wide text-sidebar-label">{t`Playground`}</span>
      <h2 className="text-base font-semibold text-sidebar-primary">{t`Test without touching the network`}</h2>
      <p className="text-[13px] leading-5 text-sidebar-muted-foreground">
        {t`A playground team has its own API keys. Simulate an incoming invoice, a delivery failure or a verification result.`}
      </p>
      <div className="flex">
        {playgroundTeamId ? (
          <Button
            size="sm"
            className={buttonClassName}
            onClick={() => {
              setActiveTeam(playgroundTeamId);
              navigate("/");
            }}
          >
            {t`Open playground`}
          </Button>
        ) : (
          <CreatePlaygroundDialog trigger={<Button size="sm" className={buttonClassName}>{t`Create playground team`}</Button>} />
        )}
      </div>
    </section>
  );
}
