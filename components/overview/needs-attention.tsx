import { Skeleton } from "@core/components/ui/skeleton";
import { StatusPixel } from "@core/components/ui/status-pixel";
import { useTranslation } from "@core/hooks/use-translation";
import { formatNumber } from "@core/lib/number-format";
import type { TransmittedDocuments } from "@peppol/api/documents";
import { UNKNOWN_OUTCOME_AFTER_MS } from "@peppol/lib/client/document-status";
import { getDocumentSummary } from "@peppol/lib/client/document-summary";
import { SampleDataBadge } from "@peppol/components/overview/sample-data";
import { rc } from "@recommand/lib/client";
import type { ComponentProps, ReactNode } from "react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

const client = rc<TransmittedDocuments>("peppol");

type DocumentsQuery = {
  deliveryFailed?: "true";
  deliveryStatus?: "pending";
  to?: Date;
};

type DocumentsSample = {
  total: number;
  /** What the first documents are about: their number and the other party. */
  first: { number: string | null; counterparty: string | null }[];
};

/** How many documents match, with the first few, for a line of context. */
async function sampleDocuments(
  teamId: string,
  companyIds: string[],
  query: DocumentsQuery
): Promise<DocumentsSample | null> {
  const response = await client[":teamId"]["documents"].$get({
    param: { teamId },
    query: { ...query, companyId: companyIds, page: 1, limit: 3, excludeAttachments: "true" },
  });
  const json = await response.json();
  if (!json.success) return null;
  return {
    total: json.pagination.total,
    first: json.documents.map((document) => {
      const summary = getDocumentSummary(document);
      return { number: summary.number, counterparty: summary.counterpartyName ?? summary.counterpartyAddress };
    }),
  };
}

/** The first names in a list, and how many more there are. */
function namesWithMore(names: (string | null)[], total: number): string {
  const known = [...new Set(names.filter((name): name is string => Boolean(name)))].slice(0, 2);
  const more = total - known.length;
  return [known.join(", "), more > 0 ? `+${more}` : ""].filter(Boolean).join(", ");
}

/**
 * What the team should look at: sends that failed, sends whose outcome is
 * still unknown and companies that still have to be verified. These do not
 * depend on the period: they stay until they are dealt with.
 */
export function NeedsAttention({
  teamId,
  companyIds,
  unverifiedCompanies,
}: {
  teamId: string;
  companyIds: string[];
  /** Names of the companies the team still has to verify, or null while unknown. */
  unverifiedCompanies: string[] | null;
}) {
  const { t, language } = useTranslation();
  const [failed, setFailed] = useState<DocumentsSample | null>(null);
  const [unknown, setUnknown] = useState<DocumentsSample | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const companyKey = companyIds.join(",");

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    (async () => {
      try {
        const [failedSample, unknownSample] = await Promise.all([
          sampleDocuments(teamId, companyIds, { deliveryFailed: "true" }),
          sampleDocuments(teamId, companyIds, {
            deliveryStatus: "pending",
            to: new Date(Date.now() - UNKNOWN_OUTCOME_AFTER_MS),
          }),
        ]);
        if (cancelled) return;
        setFailed(failedSample);
        setUnknown(unknownSample);
      } catch {
        if (cancelled) return;
        setFailed(null);
        setUnknown(null);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // companyKey stands in for companyIds, a new array on every render.
  }, [teamId, companyKey]);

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
        detail={[t`No confirmation after 4 h`, first].filter(Boolean).join(" · ")}
        action={t`Check`}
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

  return (
    <section className="flex min-w-0 flex-col rounded-lg border bg-muted px-6 pt-5 pb-1.5">
      <div className="flex items-center justify-between gap-4 pb-1.5">
        <h2 className="text-base font-semibold">{t`Needs attention`}</h2>
        {!isLoading && count > 0 && (
          <span className="rounded-sm bg-warning-soft px-2 py-0.5 text-micro text-warning-foreground tabular-nums">
            {formatNumber(count, language)}
          </span>
        )}
      </div>
      {isLoading ? (
        <div className="flex flex-col gap-3 py-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : (
        <ul className="flex flex-col">
          {items.length > 0 ? items : <li className="py-3 text-sm text-muted-foreground">{t`Nothing needs your attention.`}</li>}
          {/* PLACEHOLDER: failing webhooks. The API has no summary of the rule
              actions (webhooks) that keep failing; replace this sample row
              once it does, and count it in the total above. */}
          <AttentionItem
            pixel={{ shape: "filled", tone: "attention" }}
            title={t`Webhook failing since 11:42`}
            detail="erp.example.com/hooks/peppol · HTTP 503"
            action={t`Log`}
            to="/webhooks"
            badge={<SampleDataBadge />}
            isSample
          />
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
  badge,
  isSample,
}: {
  pixel: Pick<ComponentProps<typeof StatusPixel>, "shape" | "tone">;
  title: string;
  detail?: string;
  action: string;
  to: string;
  badge?: ReactNode;
  isSample?: boolean;
}) {
  return (
    <li className="flex gap-3 border-b py-3 last:border-b-0">
      <span className="pt-1.5">
        <StatusPixel {...pixel} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2 text-sm">
          {title}
          {badge}
        </span>
        {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
      </div>
      {isSample ? (
        <span className="shrink-0 text-sm text-muted-foreground">{action}</span>
      ) : (
        <Link to={to} className="shrink-0 text-sm underline underline-offset-4 hover:text-foreground/80">
          {action}
        </Link>
      )}
    </li>
  );
}
