import { PageTemplate } from "@core/components/page-template";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/components/ui/select";
import { Skeleton } from "@core/components/ui/skeleton";
import { toast } from "@core/components/ui/sonner";
import { useTranslation } from "@core/hooks/use-translation";
import { useActiveTeam } from "@core/hooks/user";
import { useUIConfig } from "@core/lib/ui-config-store";
import { formatNumber } from "@core/lib/number-format";
import type { Companies } from "@peppol/api/companies";
import type { Overview } from "@peppol/api/overview";
import { getCompanyVerificationState, useTeamVerificationSettings } from "@peppol/components/companies/peppol-status";
import { DocumentsChart } from "@peppol/components/overview/documents-chart";
import { KpiCard } from "@peppol/components/overview/kpi-card";
import { NeedsAttention } from "@peppol/components/overview/needs-attention";
import { OnboardingOverview } from "@peppol/components/overview/onboarding/onboarding-overview";
import { useOverviewOnboarding } from "@peppol/components/overview/onboarding/use-overview-onboarding";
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
} from "@peppol/components/overview/quota";
import type { FailingWebhook } from "@peppol/components/overview/use-overview-health";
import { setChecklistShown } from "@peppol/components/overview/onboarding/checklist-visibility";
import { getPlayground } from "@peppol/lib/client/playgrounds";
import type { DocumentStatsDay } from "@peppol/data/document-stats";
import { rc } from "@recommand/lib/client";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

const overviewClient = rc<Overview>("peppol");
const companiesClient = rc<Companies>("peppol");

type OverviewCompany = { id: string; name: string; country: string; isVerified: boolean };

type Stats = {
  sent: number;
  received: number;
  previous: { sent: number; received: number };
  deliveryStatus: { delivered: number; failed: number; pending: number; none: number };
  days: DocumentStatsDay[];
};

const ALL_COMPANIES = "all";

/**
 * The home page: while the team is still getting to its first delivered
 * document, a checklist of what is left; after that, the dashboard.
 */
export default function Page() {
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
  if (!activeTeam || !state) {
    return (
      <PageTemplate breadcrumbs={[{ label: t`Overview` }]}>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-28 rounded-lg" />
          ))}
        </div>
        <Skeleton className="h-80 rounded-lg" />
      </PageTemplate>
    );
  }
  if (state.isDocumentAccessDenied) {
    return (
      <PageTemplate breadcrumbs={[{ label: t`Overview` }]}>
        <p className="text-sm text-muted-foreground">{t`This team's documents aren't available to you.`}</p>
      </PageTemplate>
    );
  }
  return <Dashboard failingWebhooks={state.failingWebhooks} />;
}

function Dashboard({ failingWebhooks }: { failingWebhooks: FailingWebhook[] }) {
  const { t, language } = useTranslation();
  const activeTeam = useActiveTeam();
  const verificationSettings = useTeamVerificationSettings();
  const [searchParams, setSearchParams] = useSearchParams();

  const period: OverviewPeriod = isOverviewPeriod(searchParams.get("period"))
    ? (Number(searchParams.get("period")) as OverviewPeriod)
    : DEFAULT_OVERVIEW_PERIOD;
  const companyFilter = searchParams.get("company") ?? ALL_COMPANIES;

  const [companies, setCompanies] = useState<OverviewCompany[] | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [isLoadingStats, setIsLoadingStats] = useState(true);
  // Null until known, so a playground never shows a quota for a moment.
  const [isPlayground, setIsPlayground] = useState<boolean | null>(null);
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

  useEffect(() => {
    if (!activeTeam?.id) return;
    let cancelled = false;
    setCompanies(null);
    (async () => {
      try {
        const response = await companiesClient[":teamId"]["companies"].$get({
          param: { teamId: activeTeam.id },
          query: {},
        });
        const json = await response.json();
        if (cancelled) return;
        if (json.success) {
          setCompanies(
            json.companies.map((company) => ({
              id: company.id,
              name: company.name,
              country: company.country,
              isVerified: company.isVerified,
            }))
          );
        } else {
          setCompanies([]);
          toast.error(t`Failed to load companies`);
        }
      } catch {
        if (cancelled) return;
        setCompanies([]);
        toast.error(t`Failed to load companies`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTeam?.id, t]);

  useEffect(() => {
    if (!activeTeam?.id) return;
    let cancelled = false;
    setIsPlayground(null);
    getPlayground(activeTeam.id)
      .then((playground) => {
        if (!cancelled) setIsPlayground(playground?.isPlayground ?? false);
      })
      .catch(() => {
        if (!cancelled) setIsPlayground(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTeam?.id]);

  // A company filter for a company the team does not have, such as after
  // switching teams, shows everything.
  const selectedCompany = companies?.find((company) => company.id === companyFilter) ?? null;
  const companyIds = useMemo(() => (selectedCompany ? [selectedCompany.id] : []), [selectedCompany]);

  useEffect(() => {
    if (!activeTeam?.id) return;
    let cancelled = false;
    setIsLoadingStats(true);
    (async () => {
      try {
        const { from, to } = overviewPeriodRange(period);
        const response = await overviewClient[":teamId"]["overview"]["stats"].$get({
          param: { teamId: activeTeam.id },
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
  }, [activeTeam?.id, period, companyIds, timeZone, t]);

  const companiesById = useMemo(
    () => new Map((companies ?? []).map((company) => [company.id, company.name])),
    [companies]
  );
  const unverifiedCompanies = useMemo(() => {
    if (!companies || !verificationSettings.isLoaded) return null;
    return companies
      .filter((company) => !selectedCompany || company.id === selectedCompany.id)
      .filter((company) => getCompanyVerificationState(company, verificationSettings).required)
      .map((company) => company.name);
  }, [companies, selectedCompany, verificationSettings]);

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
      ? undefined
      : companyCount === 1
        ? t`1 company on the Peppol network through your integration.`
        : t`${formatNumber(companyCount, language)} companies on the Peppol network through your integration.`;

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Overview` }]}
      description={description}
      controls={
        <>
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
              {(companies ?? []).map((company) => (
                <SelectItem key={company.id} value={company.id}>
                  {company.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label={t`Sent · ${period} days`}
          value={stats ? formatNumber(stats.sent, language) : "—"}
          detail={stats && changeText(stats.sent, stats.previous.sent)}
          isLoading={isLoadingStats}
        />
        <KpiCard
          label={t`Received · ${period} days`}
          value={stats ? formatNumber(stats.received, language) : "—"}
          detail={stats && changeText(stats.received, stats.previous.received)}
          isLoading={isLoadingStats}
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
          isLoading={isLoadingStats}
        />
        {isPlayground === null ? (
          <KpiCard label={t`Quota`} value="" isLoading />
        ) : isPlayground ? (
          <PlaygroundQuotaCard />
        ) : (
          QuotaCard && activeTeam && <QuotaCard teamId={activeTeam.id} />
        )}
      </div>

      {activeTeam && (
        <>
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
            <DocumentsChart days={stats?.days ?? []} isLoading={isLoadingStats} />
            <NeedsAttention
              teamId={activeTeam.id}
              companyIds={companyIds}
              unverifiedCompanies={unverifiedCompanies}
              failingWebhooks={failingWebhooks}
            />
          </div>
          <RecentDocuments teamId={activeTeam.id} companyIds={companyIds} companiesById={companiesById} />
        </>
      )}
    </PageTemplate>
  );
}
