import { Skeleton } from "@core/components/ui/skeleton";
import { useTranslation } from "@core/hooks/use-translation";
import { toIntlLocale } from "@core/lib/intl-locale";
import { formatNumber } from "@core/lib/number-format";
import { cn } from "@core/lib/utils";
import type { ApiActivity } from "@peppol/api/api-activity";
import { rc } from "@recommand/lib/client";
import { Loader2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

const client = rc<ApiActivity>("v1");

// While the server computes newer figures, ask again this often, a few times at most
const UPDATE_POLL_MS = 3_000;
const MAX_UPDATE_POLLS = 10;

export type ApiActivitySummaryQuery = {
  apiKeyId?: string[];
  method?: string[];
  documentId?: string;
  from?: string;
  to?: string;
};

type Summary = {
  requests: number | null;
  errorRate: number | null;
  p95DurationMs: number | null;
  timedOut: boolean;
  computedAt: string;
  updating: boolean;
};

/** "2 minutes ago", or "now" within the first few seconds, in the user's language. */
function timeAgo(date: Date, language: string, now = Date.now()) {
  const seconds = Math.round((date.getTime() - now) / 1_000);
  const format = new Intl.RelativeTimeFormat(toIntlLocale(language), { numeric: "auto" });
  return seconds > -60 ? format.format(Math.min(0, seconds), "second") : format.format(Math.round(seconds / 60), "minute");
}

function formatErrorRate(rate: number, language: string) {
  if (rate > 0 && rate < 0.0005) return `<${formatNumber(0.001, language, { style: "percent", minimumFractionDigits: 1 })}`;
  if (rate === 0) return formatNumber(0, language, { style: "percent" });
  return formatNumber(rate, language, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function Figure({ label, isFirst, children }: { label: string; isFirst?: boolean; children: ReactNode }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1 px-5", isFirst ? "pl-0" : "border-l")}>
      <div className="text-table-head text-muted-foreground [text-transform:var(--table-head-transform)]">{label}</div>
      {children}
    </div>
  );
}

/**
 * The request count, error rate and p95 duration of the requests the list's
 * filters select, apart from status. The figures load on their own, so the
 * list never waits for them; cached ones that are being updated say so.
 */
export function ApiActivitySummary({
  teamId,
  query,
  scope,
}: {
  teamId: string | undefined;
  query: ApiActivitySummaryQuery;
  /** What the figures cover, such as "Last 7 days · all API keys". */
  scope: string;
}) {
  const { t, language } = useTranslation();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);
  const queryKey = JSON.stringify(query);

  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // New filters: show the loading state, not figures that belong to the old ones
    setSummary(null);
    setFailed(false);

    const load = async (poll: number) => {
      try {
        const response = await client[":teamId"]["api-activity"].summary.$get({
          param: { teamId },
          query: JSON.parse(queryKey) as ApiActivitySummaryQuery,
        });
        const json = await response.json();
        if (cancelled) return;
        if (!json.success) {
          setFailed(true);
          return;
        }
        setSummary(json.summary);
        if (json.summary.updating && poll < MAX_UPDATE_POLLS) {
          timer = setTimeout(() => void load(poll + 1), UPDATE_POLL_MS);
        }
      } catch {
        if (!cancelled) setFailed(true);
      }
    };
    void load(0);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [teamId, queryKey]);

  const isLoading = !summary && !failed;
  const unavailable = failed || summary?.timedOut;
  const value = (content: string | null) =>
    isLoading ? (
      <Skeleton className="h-10 w-20" aria-label={t`Loading`} />
    ) : (
      <div className="text-kpi">{unavailable || content === null ? "—" : content}</div>
    );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-start gap-y-3" aria-busy={isLoading || summary?.updating || undefined}>
        <Figure label={t`Requests`} isFirst>
          {value(summary?.requests == null ? null : formatNumber(summary.requests, language))}
        </Figure>
        <Figure label={t`Error rate`}>
          {value(summary?.errorRate == null ? null : formatErrorRate(summary.errorRate, language))}
        </Figure>
        <Figure label={t`P95 latency`}>
          {value(summary?.p95DurationMs == null ? null : t`${formatNumber(summary.p95DurationMs, language)} ms`)}
        </Figure>
      </div>
      <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
        <span>{scope}</span>
        {summary?.updating && (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden>·</span>
            <Loader2 className="size-3 animate-spin" />
            {t`Updated ${timeAgo(new Date(summary.computedAt), language)} · updating…`}
          </span>
        )}
      </p>
      {summary?.timedOut && (
        <p className="text-xs text-muted-foreground">
          {t`These figures took too long to compute. Choose a shorter period or narrow the filters.`}
        </p>
      )}
      {failed && <p className="text-xs text-muted-foreground">{t`These figures could not be loaded.`}</p>}
    </div>
  );
}
