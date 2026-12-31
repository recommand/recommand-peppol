import { GoToPermittedPage, RequirePermission } from "@core/components/no-access";
import { PageTemplate } from "@core/components/page-template";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/components/ui/select";
import { Skeleton } from "@core/components/ui/skeleton";
import { toast } from "@core/components/ui/sonner";
import { useTranslation } from "@core/hooks/use-translation";
import { useActiveTeam, useHasPermission } from "@core/hooks/user";
import { useUIConfig } from "@core/lib/ui-config-store";
import { formatNumber } from "@core/lib/number-format";
import type { Overview } from "@peppol/api/overview";
import { DocumentsChart } from "@peppol/components/overview/documents-chart";
import { KpiCard } from "@peppol/components/overview/kpi-card";
import { NeedsAttention } from "@peppol/components/overview/needs-attention";
import { OnboardingOverview } from "@peppol/components/overview/onboarding/onboarding-overview";
import {
  type OverviewOnboardingState,
  useOverviewOnboarding,
} from "@peppol/components/overview/onboarding/use-overview-onboarding";
import {
  DEFAULT_OVERVIEW_PERIOD,
  OVERVIEW_PERIODS,
  type OverviewPeriod,
  browserTimeZone,
  isOverviewPeriod,
  overviewPeriodRange,
  percentChange,
} from "@peppol/components/overview/period";
import { RecentDocuments } from "@peppol/components/overview/recent-documents";
import {
  OVERVIEW_QUOTA_UI_CONFIG,
  type OverviewQuotaCard,
  PlaygroundQuotaCard,
  QuotaCardSkeleton,
} from "@peppol/components/overview/quota";
import { setChecklistShown } from "@peppol/components/overview/onboarding/checklist-visibility";
import type { DocumentStatsDay } from "@peppol/data/document-stats";
import { rc } from "@recommand/lib/client";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

const overviewClient = rc<Overview>("peppol");

type Stats = {
  sent: number;
  received: number;
  previous: { sent: number; received: number };
  deliveryStatus: { delivered: number; failed: number; pending: number; none: number };
  days: DocumentStatsDay[];
};

const ALL_COMPANIES = "all";

/**
 * The 4 key figures, or 3 when the team has no quota card. With 3, the last
 * spans the second row on two columns and they share one row on wide screens,
 * so the grid has no gap.
 */
const KPI_GRID_CLASS_NAME =
  "grid gap-4 sm:grid-cols-2 sm:[&>:nth-child(3):last-child]:col-span-2 xl:grid-cols-4 xl:has-[>:nth-child(3):last-child]:grid-cols-3 xl:[&>:nth-child(3):last-child]:col-span-1";

/**
 * The home page: while the team is still getting to its first delivered
 * document, a checklist of what is left; after that, the dashboard.
 */
export default function Page() {
  return (
    <RequirePermission permission="exchange.documents.read" fallback={<GoToPermittedPage />}>
      <OverviewPage />
    </RequirePermission>
  );
}

function OverviewPage() {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  const { state } = useOverviewOnboarding(activeTeam?.id ?? "");
  const showsChecklist = Boolean(activeTeam && state && !state.isComplete);

  useEffect(() => {
    setChecklistShown(showsChecklist);
    return () => setChecklistShown(false);
  }, [showsChecklist]);

  if (activeTeam && state && !state.isComplete) {
    return <OnboardingOverview teamId={activeTeam.id} teamName={activeTeam.name} state={state} />;
  }
  if (activeTeam && state?.isDocumentAccessDenied) {
    return (
      <PageTemplate breadcrumbs={[{ label: t`Overview` }]}>
        <p className="text-sm text-muted-foreground">{t`This team's documents aren't available to you.`}</p>
      </PageTemplate>
    );
  }
  // While the state loads, the dashboard shows its own skeletons, so the
  // content comes in where they were. Another team starts afresh.
  return <Dashboard key={activeTeam?.id} state={activeTeam ? state : null} />;
}

/** The dashboard, in skeletons while `state` is null. */
function Dashboard({ state }: { state: OverviewOnboardingState | null }) {
  const { t, language } = useTranslation();
  const activeTeam = useActiveTeam();
  const teamId = activeTeam?.id ?? "";
  const canReadCompanies = useHasPermission("exchange.companies.read");
  const [searchParams, setSearchParams] = useSearchParams();

  const period: OverviewPeriod = isOverviewPeriod(searchParams.get("period"))
    ? (Number(searchParams.get("period")) as OverviewPeriod)
    : DEFAULT_OVERVIEW_PERIOD;
  const companyFilter = searchParams.get("company") ?? ALL_COMPANIES;

  const [stats, setStats] = useState<Stats | null>(null);
  const [isLoadingStats, setIsLoadingStats] = useState(true);
  const QuotaCard = useUIConfig<OverviewQuotaCard | null>(OVERVIEW_QUOTA_UI_CONFIG, null);
  const timeZone = useMemo(() => browserTimeZone(), []);

  const setFilter = (key: "period" | "company", value: string, fallback: string) => {
    setSearchParams(
      (params) => {
        const next = new URLSearchParams(params);
        if (value === fallback) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true }
    );
  };

  // The onboarding state already holds the team's companies; null while it loads.
  const companies = useMemo(
    () => (state ? [...state.companies].sort((a, b) => a.name.localeCompare(b.name)) : null),
    [state?.companies]
  );
  const hasFailed = state?.hasFailed ?? false;
  useEffect(() => {
    if (hasFailed) toast.error(t`Failed to load companies`);
  }, [hasFailed, t]);

  // A company filter for a company the team does not have, such as after
  // switching teams, shows everything. Null until the companies are known,
  // so nothing loads for all companies first.
  const selectedCompany = companies?.find((company) => company.id === companyFilter) ?? null;
  const companyIds = useMemo(
    () => (companies === null ? null : selectedCompany ? [selectedCompany.id] : []),
    [companies, selectedCompany]
  );

  useEffect(() => {
    if (!teamId || companyIds === null) return;
    let cancelled = false;
    // The figures on screen stay until the new ones arrive.
    setIsLoadingStats(true);
    (async () => {
      try {
        const { from, to } = overviewPeriodRange(period);
        const response = await overviewClient[":teamId"]["overview"]["stats"].$get({
          param: { teamId },
          query: {
            companyId: companyIds,
            from,
            to,
            timeZone,
          },
        });
        const json = await response.json();
        if (cancelled) return;
        if (json.success) {
          setStats(json.stats);
        } else {
          setStats(null);
          toast.error(t`Failed to load document statistics`);
        }
      } catch {
        if (cancelled) return;
        setStats(null);
        toast.error(t`Failed to load document statistics`);
      } finally {
        if (!cancelled) setIsLoadingStats(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [teamId, period, companyIds, timeZone, t]);

  // Skeletons only until the first figures; after that, a new period or
  // company dims the figures on screen until the new ones are in.
  const isFirstStatsLoad = isLoadingStats && stats === null;
  const areStatsStale = isLoadingStats && stats !== null;
  const hasStatsFailed = !isLoadingStats && stats === null;

  const companiesById = useMemo(
    () => new Map((companies ?? []).map((company) => [company.id, company.name])),
    [companies]
  );
  const unverifiedCompanies = useMemo(() => {
    if (!companies || !state) return null;
    // Its link goes to the companies
    if (!canReadCompanies) return [];
    const unverifiedIds = new Set(state.unverifiedCompanies.map((company) => company.id));
    return companies
      .filter((company) => !selectedCompany || company.id === selectedCompany.id)
      .filter((company) => unverifiedIds.has(company.id))
      .map((company) => company.name);
  }, [companies, selectedCompany, state?.unverifiedCompanies, canReadCompanies]);

  const periodLabels: Record<string, string> = Object.fromEntries(
    OVERVIEW_PERIODS.map((days) => [String(days), t`Last ${days} days`])
  );
  const companyLabels: Record<string, string> = {
    [ALL_COMPANIES]: t`All companies`,
    ...Object.fromEntries((companies ?? []).map((company) => [company.id, company.name])),
  };

  const changeText = (current: number, previous: number) => {
    const change = percentChange(current, previous);
    if (change === null) return t`Nothing in the previous ${period} days`;
    const signed = `${change > 0 ? "+" : ""}${formatNumber(change, language)}%`;
    return t`${signed} vs previous ${period} days`;
  };

  const outgoingWithDeliveries = stats
    ? stats.deliveryStatus.delivered + stats.deliveryStatus.failed + stats.deliveryStatus.pending
    : 0;
  const deliveredShare =
    stats && outgoingWithDeliveries > 0
      ? formatNumber(stats.deliveryStatus.delivered / outgoingWithDeliveries, language, {
          style: "percent",
          maximumFractionDigits: 1,
        })
      : "—";

  const companyCount = companies?.length ?? 0;
  const description =
    companies === null
      ? // Holds the line's place until the companies are known, so nothing moves down.
        " "
      : companyCount === 1
        ? t`1 company on the Peppol network through your integration.`
        : t`${formatNumber(companyCount, language)} companies on the Peppol network through your integration.`;

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Overview` }]}
      description={description}
      controls={
        <>
          {companies === null ? (
            <Skeleton className="h-control w-40 rounded-lg" />
          ) : (
            <Select
              value={selectedCompany ? selectedCompany.id : ALL_COMPANIES}
              onValueChange={(value) => setFilter("company", String(value ?? ALL_COMPANIES), ALL_COMPANIES)}
              items={companyLabels}
            >
              <SelectTrigger aria-label={t`Company`} className="max-w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_COMPANIES}>{t`All companies`}</SelectItem>
                {companies.map((company) => (
                  <SelectItem key={company.id} value={company.id}>
                    {company.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Select
            value={String(period)}
            onValueChange={(value) => setFilter("period", String(value), String(DEFAULT_OVERVIEW_PERIOD))}
            items={periodLabels}
          >
            <SelectTrigger aria-label={t`Period`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {OVERVIEW_PERIODS.map((days) => (
                <SelectItem key={days} value={String(days)}>
                  {periodLabels[String(days)]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </>
      }
    >
      <div className={KPI_GRID_CLASS_NAME}>
        <KpiCard
          label={t`Sent · ${period} days`}
          value={stats ? formatNumber(stats.sent, language) : "—"}
          detail={stats && changeText(stats.sent, stats.previous.sent)}
          isLoading={isFirstStatsLoad}
          isStale={areStatsStale}
        />
        <KpiCard
          label={t`Received · ${period} days`}
          value={stats ? formatNumber(stats.received, language) : "—"}
          detail={stats && changeText(stats.received, stats.previous.received)}
          isLoading={isFirstStatsLoad}
          isStale={areStatsStale}
        />
        <KpiCard
          label={t`Delivered`}
          value={deliveredShare}
          detail={
            stats &&
            (outgoingWithDeliveries > 0
              ? t`${formatNumber(stats.deliveryStatus.pending, language)} pending · ${formatNumber(stats.deliveryStatus.failed, language)} failed`
              : t`No deliveries in this period`)
          }
          isLoading={isFirstStatsLoad}
          isStale={areStatsStale}
        />
        {/* Until the team is known to be a playground or not; the quota card loads behind the same skeleton. */}
        {state === null ? (
          QuotaCard && <QuotaCardSkeleton />
        ) : state.isPlayground ? (
          <PlaygroundQuotaCard />
        ) : (
          QuotaCard && teamId && <QuotaCard teamId={teamId} />
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <DocumentsChart
          days={stats?.days ?? []}
          isLoading={isFirstStatsLoad}
          isStale={areStatsStale}
          hasFailed={hasStatsFailed}
        />
        <NeedsAttention
          teamId={teamId}
          companyIds={companyIds}
          unverifiedCompanies={unverifiedCompanies}
          failingWebhooks={state?.failingWebhooks ?? null}
        />
      </div>
      <RecentDocuments teamId={teamId} companyIds={companyIds} companiesById={companiesById} />
    </PageTemplate>
  );
}
