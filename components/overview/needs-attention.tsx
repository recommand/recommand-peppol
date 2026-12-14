import { Skeleton } from "@core/components/ui/skeleton";
import { StatusPixel } from "@core/components/ui/status-pixel";
import { useTranslation } from "@core/hooks/use-translation";
import { formatNumber } from "@core/lib/number-format";
import type { Overview } from "@peppol/api/overview";
import { UNKNOWN_OUTCOME_AFTER_MS } from "@peppol/lib/client/document-status";
import type { FailedRuleDeliveries } from "@peppol/components/overview/use-overview-health";
import { deliveryLogHref } from "@peppol/components/delivery-log/types";
import { rc } from "@recommand/lib/client";
import type { ComponentProps, ReactNode } from "react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

const overviewClient = rc<Overview>("peppol");

type DocumentsSample = {
  total: number;
  /** What the first documents are about: their number and the other party. */
  first: { number: string | null; counterparty: string | null }[];
};

/** The first names in a list, and how many more there are. */
function namesWithMore(names: (string | null)[], total: number): string {
  const known = [...new Set(names.filter((name): name is string => Boolean(name)))].slice(0, 2);
  const more = total - known.length;
  return [known.join(", "), more > 0 ? `+${more}` : ""].filter(Boolean).join(", ");
}


/**
 * What the team should look at: sends of the last 30 days that failed or whose
 * outcome is still unknown, companies that still have to be verified and
 * deliveries of the team's rules of the last 30 days that failed. These do not
 * follow the overview's period.
 */
export function NeedsAttention({
  teamId,
  companyIds,
  unverifiedCompanies,
  failedRuleDeliveries,
  emptyText,
}: {
  teamId: string;
  /** The companies to look at, all when empty; null while the selection is unknown, which loads nothing yet. */
  companyIds: string[] | null;
  /** Names of the companies the team still has to verify, or null while unknown. */
  unverifiedCompanies: string[] | null;
  /** The team's failed webhook and rule email deliveries, or null while unknown. */
  failedRuleDeliveries: FailedRuleDeliveries | null;
  /** What shows when nothing needs attention. */
  emptyText?: string;
}) {
  const { t, language } = useTranslation();
  const [failed, setFailed] = useState<DocumentsSample | null>(null);
  const [unknown, setUnknown] = useState<DocumentsSample | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [hasFailed, setHasFailed] = useState(false);
  const companyKey = companyIds?.join(",") ?? null;

  useEffect(() => {
    if (companyIds === null) return;
    let cancelled = false;
    setIsLoading(true);
    (async () => {
      try {
        // One call holds both: the failed sends and those of unknown outcome.
        const response = await overviewClient[":teamId"]["overview"]["attention"].$get({
          param: { teamId },
          query: { companyId: companyIds },
        });
        const json = await response.json();
        const failedSample = json.success ? json.attention.failed : null;
        const unknownSample = json.success ? json.attention.unknownOutcome : null;
        if (cancelled) return;
        setFailed(failedSample);
        setUnknown(unknownSample);
        setHasFailed(failedSample === null || unknownSample === null);
      } catch {
        if (cancelled) return;
        setFailed(null);
        setUnknown(null);
        setHasFailed(true);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // companyKey stands in for companyIds, a new array on every render.
  }, [teamId, companyKey]);

  // Every part has to be known first, or the all-clear would show before an item comes in.
  const isPending = isLoading || companyIds === null || unverifiedCompanies === null || failedRuleDeliveries === null;
  const items: ReactNode[] = [];
  let count = 0;

  if (failed && failed.total > 0) {
    count += failed.total;
    items.push(
      <AttentionItem
        key="failed"
        pixel={{ shape: "filled", tone: "attention" }}
        title={
          failed.total === 1
            ? t`1 delivery failed`
            : t`${formatNumber(failed.total, language)} deliveries failed`
        }
        detail={namesWithMore(
          failed.first.map((document) => document.counterparty),
          failed.total
        )}
        action={t`Review`}
        to="/documents?view=failed"
      />
    );
  }

  if (unknown && unknown.total > 0) {
    count += unknown.total;
    const first = unknown.first[0]?.number;
    items.push(
      <AttentionItem
        key="unknown"
        pixel={{ shape: "unknown" }}
        title={
          unknown.total === 1
            ? t`1 delivery outcome unknown`
            : t`${formatNumber(unknown.total, language)} delivery outcomes unknown`
        }
        detail={[t`No confirmation after ${formatNumber(UNKNOWN_OUTCOME_AFTER_MS / 3_600_000, language)} h`, first]
          .filter(Boolean)
          .join(" · ")}
        action={t`Review`}
        to="/documents?view=unknown"
      />
    );
  }

  if (unverifiedCompanies && unverifiedCompanies.length > 0) {
    count += unverifiedCompanies.length;
    items.push(
      <AttentionItem
        key="verification"
        pixel={{ shape: "half", tone: "normal" }}
        title={
          unverifiedCompanies.length === 1
            ? t`1 company awaiting verification`
            : t`${formatNumber(unverifiedCompanies.length, language)} companies awaiting verification`
        }
        detail={namesWithMore(unverifiedCompanies, unverifiedCompanies.length)}
        action={t`Open`}
        to="/companies"
      />
    );
  }

  // One line for every failed delivery of a rule, as many as the delivery log
  // shows behind its link, which filters on the same period and leaves tests out.
  if (failedRuleDeliveries && failedRuleDeliveries.total > 0) {
    const total = failedRuleDeliveries.total;
    count += total;
    items.push(
      <AttentionItem
        key="rule-deliveries"
        pixel={{ shape: "filled", tone: "attention" }}
        title={
          total === 1
            ? t`1 automation rule delivery failed`
            : t`${formatNumber(total, language)} automation rule deliveries failed`
        }
        detail={namesWithMore(
          failedRuleDeliveries.first.map((delivery) => delivery.ruleName),
          total
        )}
        action={t`Log`}
        to={deliveryLogHref({ outcome: "failed", since: failedRuleDeliveries.since, test: false })}
      />
    );
  }

  return (
    <section className="flex min-w-0 flex-col rounded-lg border bg-muted px-6 pt-5 pb-1.5">
      <div className="flex items-center justify-between gap-4 pb-1.5">
        <h2 className="text-base font-semibold">{t`Needs attention`}</h2>
        {!isPending && count > 0 && (
          <span className="rounded-sm bg-warning-soft px-2 py-0.5 text-micro text-warning-foreground tabular-nums">
            {formatNumber(count, language)}
          </span>
        )}
      </div>
      {isPending ? (
        <div className="flex flex-col gap-3 py-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : (
        <ul className="flex flex-col">
          {/* Without the documents, an empty list would claim that nothing failed. */}
          {hasFailed && (
            <li className="border-b py-3 text-sm text-muted-foreground last:border-b-0">{t`Failed to load documents`}</li>
          )}
          {items}
          {items.length === 0 && !hasFailed && (
            <li className="py-3 text-sm text-muted-foreground">{emptyText ?? t`Nothing needs your attention.`}</li>
          )}
        </ul>
      )}
    </section>
  );
}

function AttentionItem({
  pixel,
  title,
  detail,
  action,
  to,
}: {
  pixel: Pick<ComponentProps<typeof StatusPixel>, "shape" | "tone">;
  title: string;
  detail?: string;
  action: string;
  to: string;
}) {
  return (
    <li className="flex gap-3 border-b py-3 last:border-b-0">
      <span className="pt-1.5">
        <StatusPixel {...pixel} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm">{title}</span>
        {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
      </div>
      <Link to={to} className="shrink-0 text-sm underline underline-offset-4 hover:text-foreground/80">
        {action}
      </Link>
    </li>
  );
}
