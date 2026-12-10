import { ConfirmDialog } from "@core/components/confirm-dialog";
import { Button } from "@core/components/ui/button";
import { toast } from "@core/components/ui/sonner";
import { StatusLabel, StatusPixel } from "@core/components/ui/status-pixel";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";
import type { TransmittedDocumentWithoutBody } from "@peppol/data/transmitted-documents";
import { getDocumentTypeLabel } from "@peppol/lib/client/document-type-labels";
import {
  type DocumentStatus,
  getDocumentStatus,
  getDocumentStatusPixel,
} from "@peppol/lib/client/document-status";
import { formatAmount, getDocumentSummary } from "@peppol/lib/client/document-summary";
import { DeliveryFailureCallout } from "@peppol/components/documents/delivery-failure-callout";
import { buildDocumentTimeline } from "@peppol/components/documents/document-timeline";
import { ArrowUpRight, Copy, X } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

type DocumentDetailPanelProps = {
  document: TransmittedDocumentWithoutBody;
  companyName: string | undefined;
  onClose: () => void;
  onToggleRead: () => void;
  onDownload: () => void;
  onDelete: () => Promise<void>;
};

/**
 * The document selected in the documents view: where it stands, why it failed
 * when it did, what happened to it, and the identifiers to look it up by.
 */
export function DocumentDetailPanel({
  document,
  companyName,
  onClose,
  onToggleRead,
  onDownload,
  onDelete,
}: DocumentDetailPanelProps) {
  const { t, language } = useTranslation();
  const status = getDocumentStatus(document);
  const summary = getDocumentSummary(document);
  const typeLabel = getDocumentTypeLabel(t, document.type);
  const outgoing = document.direction === "outgoing";
  const failures = (document.deliveries ?? []).filter((delivery) => delivery.status === "failed");

  const statusText: Record<DocumentStatus, string> = {
    delivered: t`Delivered`,
    failed: t`Delivery failed`,
    sending: t`Awaiting confirmation`,
    unknown: t`Outcome unknown`,
    received: t`Received`,
  };

  const counterparty = summary.counterpartyName ?? summary.counterpartyAddress ?? t`unknown party`;
  const title = outgoing ? t`${typeLabel} to ${counterparty}` : t`${typeLabel} from ${counterparty}`;

  const timeline = buildDocumentTimeline(document, t);
  const createdAt = new Date(document.createdAt);
  const time = (date: Date) =>
    date.toDateString() === new Date().toDateString()
      ? date.toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      : date.toLocaleString(language, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  return (
    <div className="flex min-h-full flex-col">
      <div className="sticky top-0 z-10 flex h-14 shrink-0 items-center justify-between gap-4 border-b bg-background px-6">
        <span className="truncate font-mono text-sm">{summary.number ?? document.id}</span>
        <div className="flex shrink-0 items-center gap-3">
          <Link
            to={`/documents/${document.id}`}
            className="inline-flex items-center gap-1 text-sm text-primary underline decoration-1 [text-underline-position:from-font]"
          >
            {t`Open full page`}
            <ArrowUpRight className="size-3.5" />
          </Link>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label={t`Close`}>
            <X />
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-6 px-6 py-6">
        <div className="flex flex-col gap-2">
          <StatusLabel {...getDocumentStatusPixel(status)} className="font-normal">
            {statusText[status]}
          </StatusLabel>
          <h2 className="text-xl font-medium text-balance">{title}</h2>
          <div className="flex items-baseline justify-between gap-4">
            <span className="text-3xl font-semibold">
              {summary.amount !== null ? formatAmount(summary.amount, summary.currency, language) : "—"}
            </span>
            {companyName && (
              <span className="truncate text-sm text-muted-foreground">
                {outgoing ? t`from ${companyName}` : t`to ${companyName}`}
              </span>
            )}
          </div>
        </div>

        {failures.map((delivery) => (
          <DeliveryFailureCallout key={delivery.id} delivery={delivery} />
        ))}

        <section className="flex flex-col gap-3">
          <h3 className="text-table-head text-muted-foreground [text-transform:var(--table-head-transform)]">
            {outgoing ? t`Delivery` : t`History`}
          </h3>
          <ol className="flex flex-col">
            {timeline.map((event, index) => (
              <li
                key={event.key}
                className={cn(
                  "relative flex items-start justify-between gap-4 pb-4 pl-6 last:pb-0",
                  index < timeline.length - 1 &&
                    "before:absolute before:top-3 before:bottom-0 before:left-[4px] before:w-px before:bg-status-normal"
                )}
              >
                <StatusPixel {...event.pixel} className="absolute top-1.5 left-0" />
                <div className="flex min-w-0 flex-col">
                  <span className="text-sm">{event.label}</span>
                  {event.detail && (
                    <span className={cn("text-xs", event.attention ? "text-warning-foreground" : "text-muted-foreground")}>
                      {event.detail}
                    </span>
                  )}
                </div>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{time(event.at)}</span>
              </li>
            ))}
          </ol>
        </section>

        <dl className="flex flex-col divide-y border-y">
          {outgoing ? (
            <Field label={t`Recipient`} mono>
              {summary.counterpartyAddress ?? "—"}
            </Field>
          ) : (
            <Field label={t`Sender`} mono>
              {document.senderId}
            </Field>
          )}
          <Field label={t`Company`}>{companyName ?? document.companyId}</Field>
          <Field label={t`Created`}>{createdAt.toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })}</Field>
          <Field label={t`Document ID`} mono>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 hover:text-foreground"
              onClick={() => {
                navigator.clipboard.writeText(document.id);
                toast.success(t`Document ID copied to clipboard`);
              }}
              title={t`Copy document ID`}
            >
              <span className="truncate">{document.id}</span>
              <Copy className="size-3.5 shrink-0 text-muted-foreground" />
            </button>
          </Field>
        </dl>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Button variant="link" onClick={onDownload}>
            {t`Download package`}
          </Button>
          {!outgoing && (
            <Button variant="link" onClick={onToggleRead}>
              {document.readAt ? t`Mark as unread` : t`Mark as read`}
            </Button>
          )}
          <ConfirmDialog
            title={t`Delete document`}
            description={t`Are you sure you want to delete this document? This action cannot be undone.`}
            confirmButtonText={t`Delete`}
            onConfirm={onDelete}
            trigger={
              <Button variant="link" className="text-destructive">
                {t`Delete`}
              </Button>
            }
          />
        </div>
      </div>
    </div>
  );
}

function Field({ label, mono, children }: { label: string; mono?: boolean; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 truncate text-right text-sm", mono && "font-mono")}>{children}</dd>
    </div>
  );
}
