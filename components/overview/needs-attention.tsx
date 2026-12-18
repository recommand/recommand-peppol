import { Skeleton } from "@core/components/ui/skeleton";
import { StatusPixel } from "@core/components/ui/status-pixel";
import { useTranslation } from "@core/hooks/use-translation";
import { formatDate } from "@core/lib/date-format";
import { formatNumber } from "@core/lib/number-format";
import type { TransmittedDocuments } from "@peppol/api/documents";
import { UNKNOWN_OUTCOME_AFTER_MS } from "@peppol/lib/client/document-status";
import { getDocumentSummary } from "@peppol/lib/client/document-summary";
import type { FailingWebhook } from "@peppol/components/overview/use-overview-health";
import { rc } from "@recommand/lib/client";
import type { ComponentProps, ReactNode } from "react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

const client = rc<TransmittedDocuments>("peppol");

type DocumentsQuery = {
  deliveryFailed?: "true";
  deliveryStatus?: "pending";
  from?: Date;
  to?: Date;
};

/**
 * How far back sends count. A send that failed long ago and was never sent
 * again would otherwise stay here for good, with nothing to clear it; the
 * documents list keeps every one of them.
 */
const ATTENTION_WINDOW_DAYS = 30;
const ATTENTION_WINDOW_MS = ATTENTION_WINDOW_DAYS * 24 * 60 * 60 * 1000;

type DocumentsSample = {
  /** How many documents match, up to the server's cap. */
  total: number;
  /** Whether more documents match than `total`. */
  isTotalCapped: boolean;
  /** What the first documents are about: their number and the other party. */
  first: { number: string | null; counterparty: string | null }[];
};

/** How many documents match, with the first few, for a line of context. */
async function sampleDocuments(
  teamId: string,
  companyIds: string[],
  query: DocumentsQuery
): Promise<DocumentsSample | null> {
  // The feed, because it counts only up to a cap: an exact count of a large
  // team's sends takes long and says no more than "10,000+".
  const response = await client[":teamId"]["documents"]["feed"].$get({
    param: { teamId },
    query: { ...query, companyId: companyIds, limit: 3, excludeAttachments: "true" },
  });
  const json = await response.json();
  if (!json.success) return null;
  return {
    total: json.total ?? 0,
    isTotalCapped: json.isTotalCapped,
    first: json.documents.map((document) => {
      const summary = getDocumentSummary(document);
      return { number: summary.number, counterparty: summary.counterpartyName ?? summary.counterpartyAddress };
    }),
  };
}

/** A sample's total for a sentence, with a "+" when more documents match. */
function formatSampleTotal(sample: DocumentsSample, language: string): string {
  return `${formatNumber(sample.total, language)}${sample.isTotalCapped ? "+" : ""}`;
}

/** The first names in a list, and how many more there are. */
function namesWithMore(names: (string | null)[], total: number): string {
  const known = [...new Set(names.filter((name): name is string => Boolean(name)))].slice(0, 2);
  const more = total - known.length;
  return [known.join(", "), more > 0 ? `+${more}` : ""].filter(Boolean).join(", ");
}

/** A webhook endpoint as a short line: its host and path. */
function endpointLabel(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url;
  }
}

/** Why a webhook's last delivery failed: the endpoint's HTTP status, or the error when it did not answer. */
function webhookFailure(webhook: FailingWebhook): string | null {
  if (webhook.lastResponseStatus !== null) return `HTTP ${webhook.lastResponseStatus}`;
  return webhook.lastError;
}

/**
 * What the team should look at: sends of the last 30 days that failed or whose
 * outcome is still unknown, companies that still have to be verified and
 * webhooks that fail. These do not follow the overview's period.
 */
export function NeedsAttention({
  teamId,
  companyIds,
  unverifiedCompanies,
  failingWebhooks,
  emptyText,
}: {
  teamId: string;
  /** The companies to look at, all when empty; null while the selection is unknown, which loads nothing yet. */
  companyIds: string[] | null;
  /** Names of the companies the team still has to verify, or null while unknown. */
  unverifiedCompanies: string[] | null;
  /** The team's webhooks whose last delivery failed, or null while unknown. */
  failingWebhooks: FailingWebhook[] | null;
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
        const now = Date.now();
        const from = new Date(now - ATTENTION_WINDOW_MS);
        const [failedSample, unknownSample] = await Promise.all([
          sampleDocuments(teamId, companyIds, { deliveryFailed: "true", from }),
          sampleDocuments(teamId, companyIds, {
            deliveryStatus: "pending",
            from,
            to: new Date(now - UNKNOWN_OUTCOME_AFTER_MS),
          }),
        ]);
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
  const isPending = isLoading || companyIds === null || unverifiedCompanies === null || failingWebhooks === null;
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
            : t`${formatSampleTotal(failed, language)} deliveries failed`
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
            : t`${formatSampleTotal(unknown, language)} delivery outcomes unknown`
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

  if (failingWebhooks && failingWebhooks.length > 0) {
    count += failingWebhooks.length;
    const [first] = failingWebhooks;
    const sinceText = formatDate(first.failingSince, "eventTime", language);
    items.push(
      <AttentionItem
        key="webhooks"
        pixel={{ shape: "filled", tone: "attention" }}
        title={
          failingWebhooks.length === 1
            ? t`Webhook failing since ${sinceText}`
            : t`${formatNumber(failingWebhooks.length, language)} webhooks failing`
        }
        detail={
          failingWebhooks.length === 1
            ? [endpointLabel(first.url), webhookFailure(first)].filter(Boolean).join(" · ")
            : namesWithMore(
                failingWebhooks.map((webhook) => endpointLabel(webhook.url)),
                failingWebhooks.length
              )
        }
        action={t`Log`}
        to={failingWebhooks.length === 1 ? `/webhooks/${first.ruleId}` : "/webhooks"}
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
