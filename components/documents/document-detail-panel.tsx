import { ConfirmDialog } from "@core/components/confirm-dialog";
import { DateTime } from "@core/components/date-time";
import { DetailItem, DetailList, DetailSection } from "@core/components/detail-list";
import { SidePanel } from "@core/components/side-panel";
import { AsyncButton } from "@core/components/async-button";
import { Button, ButtonLink } from "@core/components/ui/button";
import { toast } from "@core/components/ui/sonner";
import { StatusLabel, StatusPixel } from "@core/components/ui/status-pixel";
import { useTranslation } from "@core/hooks/use-translation";
import { formatAmount } from "@core/lib/number-format";
import { cn } from "@core/lib/utils";
import type { TransmittedDocumentWithoutBody } from "@peppol/data/transmitted-documents";
import { getDocumentTypeLabel } from "@peppol/lib/client/document-type-labels";
import {
  type DocumentStatus,
  getDocumentStatus,
  getDocumentStatusPixel,
} from "@peppol/lib/client/document-status";
import { getDocumentSummary } from "@peppol/lib/client/document-summary";
import { DeliveryFailureCallout } from "@peppol/components/documents/delivery-failure-callout";
import { buildDocumentTimeline } from "@peppol/components/documents/document-timeline";
import { DeliveryRecipients } from "@peppol/components/documents/delivery-recipients";
import { ValidationDetailText } from "@peppol/components/validation-details";
import { DocumentLabelPicker } from "@peppol/components/document-label-picker";
import { LabelBadge } from "@peppol/components/label-badge";
import type { Label } from "@peppol/types/label";
import { Copy } from "lucide-react";
import { Link } from "react-router-dom";

type DocumentDetailPanelProps = {
  document: TransmittedDocumentWithoutBody;
  companyName: string | undefined;
  /** The team's labels, to pick from. */
  labels: Label[];
  onClose: () => void;
  onToggleRead: () => Promise<void>;
  onDownload: () => Promise<void>;
  /** Deletes the document; throws when it is not deleted. */
  onDelete: () => Promise<void>;
  onAssignLabel: (label: Label) => Promise<void>;
  onUnassignLabel: (label: Pick<Label, "id">) => Promise<void>;
};

/**
 * The document selected in the documents view: where it stands, why it failed
 * when it did, what happened to it, its labels and the identifiers to look it
 * up by. The full page has the rest.
 */
export function DocumentDetailPanel({
  document,
  companyName,
  labels,
  onClose,
  onToggleRead,
  onDownload,
  onDelete,
  onAssignLabel,
  onUnassignLabel,
}: DocumentDetailPanelProps) {
  const { t, language } = useTranslation();
  const status = getDocumentStatus(document);
  const summary = getDocumentSummary(document);
  const typeLabel = getDocumentTypeLabel(t, document.type);
  const outgoing = document.direction === "outgoing";
  const failures = (document.deliveries ?? []).filter((delivery) => delivery.status === "failed");
  const documentLabels = document.labels ?? [];

  const statusText: Record<DocumentStatus, string> = {
    delivered: t`Delivered`,
    failed: t`Delivery failed`,
    sending: t`Awaiting confirmation`,
    unknown: t`Unknown outcome`,
    notSent: t`Not sent`,
    received: t`Received`,
  };

  const counterparty = summary.counterpartyName ?? summary.counterpartyAddress ?? t`unknown party`;
  const title = outgoing ? t`${typeLabel} to ${counterparty}` : t`${typeLabel} from ${counterparty}`;
  const timeline = buildDocumentTimeline(document, t);

  return (
    <SidePanel
      eyebrow={
        <StatusLabel {...getDocumentStatusPixel(status)} className="font-normal">
          {statusText[status]}
        </StatusLabel>
      }
      title={title}
      subtitle={
        <>
          <span className="font-mono">{summary.number ?? document.id}</span>
          {companyName && <> · {outgoing ? t`from ${companyName}` : t`to ${companyName}`}</>}
        </>
      }
      onClose={onClose}
      footer={
        <>
          <ButtonLink size="sm" render={<Link to={`/documents/${document.id}`} />}>
            {t`Open full page`}
          </ButtonLink>
          <AsyncButton variant="outline" size="sm" onClick={onDownload}>
            {t`Download package`}
          </AsyncButton>
          <AsyncButton variant="outline" size="sm" onClick={onToggleRead}>
            {document.readAt ? t`Mark as unread` : t`Mark as read`}
          </AsyncButton>
        </>
      }
      footerEnd={
        <ConfirmDialog
          title={t`Delete document`}
          description={t`The document and its delivery history are removed from Recommand. This cannot be undone.`}
          confirmButtonText={t`Delete document`}
          onConfirm={onDelete}
          trigger={
            <Button variant="destructive" size="sm">
              {t`Delete`}
            </Button>
          }
        />
      }
    >
      <span className="text-3xl font-semibold">
        {summary.amount !== null ? formatAmount(summary.amount, summary.currency, language) : "—"}
      </span>

      {failures.map((delivery) => (
        <DeliveryFailureCallout key={delivery.id} delivery={delivery} />
      ))}

      <DetailSection title={outgoing ? t`Delivery` : t`History`}>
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
              <DateTime
                value={event.at}
                format="eventTime"
                className="shrink-0 text-xs text-muted-foreground tabular-nums"
              />
            </li>
          ))}
        </ol>
      </DetailSection>

      <DetailSection title={t`Labels`}>
        <div className="flex flex-wrap items-center gap-1.5">
          {documentLabels.map((label) => (
            <LabelBadge
              key={label.id}
              name={label.name}
              colorHex={label.colorHex}
              onRemove={() => onUnassignLabel(label)}
            />
          ))}
          <DocumentLabelPicker
            labels={labels}
            assignedLabels={documentLabels}
            onAssign={onAssignLabel}
            onUnassign={onUnassignLabel}
            showAssignedLabels
            title={t`Document labels`}
            trigger={
              <button
                type="button"
                className="rounded-sm border border-dashed border-input px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
              >
                {t`+ Label`}
              </button>
            }
          />
        </div>
      </DetailSection>

      <DetailSection title={t`Details`}>
        <DetailList>
          {!outgoing && (
            <DetailItem label={t`Sender`} mono>
              {document.senderId}
            </DetailItem>
          )}
          <DetailItem label={t`Company`}>{companyName ?? document.companyId}</DetailItem>
          <DetailItem label={t`Validation`}>
            <ValidationDetailText validation={document.validation} />
          </DetailItem>
          <DetailItem label={t`Created`}>
            <DateTime value={document.createdAt} format="dateTime" />
          </DetailItem>
          <DetailItem label={t`Document ID`} mono>
            <button
              type="button"
              className="inline-flex max-w-full items-center gap-1.5 hover:text-muted-foreground"
              onClick={() => {
                navigator.clipboard.writeText(document.id);
                toast.success(t`Document ID copied to clipboard`);
              }}
              title={t`Copy document ID`}
            >
              <span className="truncate">{document.id}</span>
              <Copy className="size-3.5 shrink-0 text-muted-foreground" />
            </button>
          </DetailItem>
        </DetailList>
      </DetailSection>

      {outgoing && (
        <DetailSection title={t`Delivered to`}>
          <DeliveryRecipients document={document} />
        </DetailSection>
      )}
    </SidePanel>
  );
}
