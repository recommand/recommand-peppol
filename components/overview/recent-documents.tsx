import { DateTime } from "@core/components/date-time";
import { Skeleton } from "@core/components/ui/skeleton";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { useTranslation } from "@core/hooks/use-translation";
import { formatAmount } from "@core/lib/number-format";
import type { TransmittedDocuments } from "@peppol/api/documents";
import { getDocumentStatus, getDocumentStatusLabel, getDocumentStatusPixel } from "@peppol/lib/client/document-status";
import { shortenId } from "@core/lib/shorten-id";
import { getDocumentSummary } from "@peppol/lib/client/document-summary";
import { rc } from "@recommand/lib/client";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

const client = rc<TransmittedDocuments>("peppol");

type RecentDocument = Extract<
  Awaited<ReturnType<Awaited<ReturnType<(typeof client)[":teamId"]["documents"]["feed"]["$get"]>>["json"]>>,
  { success: true }
>["documents"][number];

const RECENT_DOCUMENTS_LIMIT = 5;

/** The latest documents the team sent or received, newest first. */
export function RecentDocuments({
  teamId,
  companyIds,
  companiesById,
}: {
  teamId: string;
  /** The companies to show documents of, all when empty; null while the selection is unknown, which loads nothing yet. */
  companyIds: string[] | null;
  companiesById: Map<string, string>;
}) {
  const { t, language } = useTranslation();
  const [documents, setDocuments] = useState<RecentDocument[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasFailed, setHasFailed] = useState(false);
  const companyKey = companyIds?.join(",") ?? null;

  useEffect(() => {
    if (companyIds === null) return;
    let cancelled = false;
    setIsLoading(true);
    (async () => {
      try {
        // The feed, because it can leave out the total, which nothing here shows
        // and which takes long to count for a team with many documents.
        const response = await client[":teamId"]["documents"]["feed"].$get({
          param: { teamId },
          query: {
            companyId: companyIds,
            limit: RECENT_DOCUMENTS_LIMIT,
            excludeAttachments: "true",
            includeTotal: "false",
          },
        });
        const json = await response.json();
        if (cancelled) return;
        if (json.success) {
          setDocuments(json.documents);
          setHasFailed(false);
        } else {
          setHasFailed(true);
        }
      } catch {
        if (!cancelled) setHasFailed(true);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // companyKey stands in for companyIds, a new array on every render.
  }, [teamId, companyKey]);

  return (
    <section className="flex min-w-0 flex-col rounded-lg border px-6 pt-4 pb-1">
      <div className="flex items-center justify-between gap-4 pb-3">
        <h2 className="text-base font-semibold">{t`Recent documents`}</h2>
        <Link to="/documents" className="text-sm underline underline-offset-4 hover:text-foreground/80">
          {t`All documents`}
        </Link>
      </div>
      {isLoading || companyIds === null ? (
        <div className="flex flex-col">
          {Array.from({ length: RECENT_DOCUMENTS_LIMIT }, (_, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders without identity.
            <div key={index} className="flex h-10 items-center border-t">
              <Skeleton className="h-4 w-full" />
            </div>
          ))}
        </div>
      ) : hasFailed ? (
        <p className="border-t py-4 text-sm text-muted-foreground">{t`Failed to load documents`}</p>
      ) : documents.length === 0 ? (
        <p className="border-t py-4 text-sm text-muted-foreground">{t`No documents yet.`}</p>
      ) : (
        <ul className="flex flex-col">
          {documents.map((document) => {
            const status = getDocumentStatus(document);
            const summary = getDocumentSummary(document);
            const outgoing = document.direction === "outgoing";
            return (
              <li key={document.id} className="border-t">
                <Link
                  to={`/documents/${document.id}`}
                  className="grid h-10 grid-cols-[7.5rem_minmax(0,10.5rem)_minmax(0,1fr)_auto] items-center gap-4 outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring md:grid-cols-[7.5rem_minmax(0,10.5rem)_minmax(0,1fr)_minmax(0,10rem)_6rem] xl:grid-cols-[7.5rem_minmax(0,11rem)_minmax(0,1fr)_minmax(0,14rem)_8rem_7rem]"
                >
                  <StatusLabel {...getDocumentStatusPixel(status)} className="text-sm font-normal whitespace-nowrap">
                    {getDocumentStatusLabel(t, status)}
                  </StatusLabel>
                  <span className="truncate font-mono text-sm" title={summary.number ? undefined : document.id}>
                    <span aria-hidden="true">{outgoing ? "↗" : "↙"}</span>
                    <span className="sr-only">{outgoing ? t`Sent` : t`Received`}</span>{" "}
                    {summary.number ?? shortenId(document.id)}
                  </span>
                  <span className="truncate text-sm">
                    {summary.counterpartyName ?? summary.counterpartyAddress ?? "—"}
                  </span>
                  <span className="hidden truncate text-sm text-muted-foreground md:block">
                    {companiesById.get(document.companyId) ?? ""}
                  </span>
                  <span className="text-right text-sm whitespace-nowrap tabular-nums">
                    {summary.amount !== null ? formatAmount(summary.amount, summary.currency, language) : "—"}
                  </span>
                  <DateTime
                    value={document.createdAt}
                    format="compact"
                    className="hidden text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums xl:block"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
