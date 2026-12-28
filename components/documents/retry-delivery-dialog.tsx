import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@core/components/ui/alert-dialog";
import { DateTime } from "@core/components/date-time";
import { Button } from "@core/components/ui/button";
import { Checkbox } from "@core/components/ui/checkbox";
import { Spinner } from "@core/components/ui/spinner";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { toast } from "@core/components/ui/sonner";
import { useTranslation } from "@core/hooks/use-translation";
import { useActiveTeam } from "@core/hooks/user";
import type { TransmittedDocuments } from "@peppol/api/documents";
import type { DeliverySummary } from "@peppol/data/deliveries/model";
import type { TransmittedDocumentWithoutBody } from "@peppol/data/transmitted-documents";
import { getDocumentStatus, getDocumentStatusPixel } from "@peppol/lib/client/document-status";
import { getDocumentSummary } from "@peppol/lib/client/document-summary";
import { rc } from "@recommand/lib/client";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useEffect, useId, useState } from "react";

const client = rc<TransmittedDocuments>("peppol");

type RetryDocument = Pick<
  TransmittedDocumentWithoutBody,
  "id" | "type" | "direction" | "parsed" | "receiverId" | "senderId" | "createdAt" | "deliveries"
> & { documentNumber?: string | null };

/**
 * Asks to send one delivery of a document again, over the same channel to the same
 * address, and does so. After a failure that is a plain confirmation; after a
 * delivery that arrived, or whose outcome is unknown, the recipient may get the
 * document twice, so that has to be acknowledged first. The dialog holds one
 * idempotency key while it is open, so a double click or a repeat after a lost
 * response sends once.
 */
export function RetryDeliveryDialog({
  document,
  delivery,
  open,
  onOpenChange,
  onRetried,
}: {
  document: RetryDocument;
  delivery: DeliverySummary;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the new delivery once the retry was accepted, refused or left unknown. */
  onRetried: (delivery: DeliverySummary) => void;
}) {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  const checkboxId = useId();
  const [acknowledged, setAcknowledged] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  // Whether an email retry has only the default subject, text and attachments: the
  // document was sent before the sender's own were kept.
  const [defaultEmailContent, setDefaultEmailContent] = useState(false);

  const summary = getDocumentSummary(document as never);
  const recipient = summary.counterpartyName ?? delivery.address;
  const number = summary.number ?? document.documentNumber ?? document.id;
  const isEmail = delivery.channel === "email";
  const arrived = delivery.status === "delivered";
  const unknown = delivery.status === "pending";
  const needsAcknowledgement = arrived || unknown;
  const otherChannels = (document.deliveries ?? []).filter(
    (other) => other.channel !== delivery.channel && other.status === "delivered"
  );

  const eyebrow = isEmail ? t`Retry email delivery · ${number}` : t`Retry Peppol delivery · ${number}`;
  const title = isEmail ? t`Email ${recipient} again?` : t`Send to ${recipient} again?`;
  const description = arrived
    ? isEmail
      ? t`This email already arrived. Only the email is sent again; the other deliveries are left as they are.`
      : t`This document already arrived over Peppol. It is sent again over Peppol, to the same recipient.`
    : unknown
      ? t`It is unknown whether the earlier delivery arrived: the channel stopped answering.`
      : t`The earlier delivery failed, so the recipient does not have this document yet.`;
  const warning = isEmail
    ? t`${recipient} will receive this email twice`
    : arrived
      ? t`${recipient} will receive this document twice`
      : t`${recipient} may receive this document twice`;
  const hint =
    otherChannels.length > 0
      ? otherChannels[0]!.channel === "peppol"
        ? t`They also have the document over Peppol. Let them know, so it is not booked again.`
        : t`They also have the document by email. Let them know, so it is not booked again.`
      : t`Let them know, so it is not booked again.`;
  const billing = isEmail
    ? t`Billed as a new transmission, unless the mail service refuses it.`
    : t`Billed as a new transmission, unless the recipient's access point refuses it.`;
  const confirmLabel = isEmail
    ? t`Retry email`
    : needsAcknowledgement
      ? t`Retry anyway`
      : t`Retry`;
  const earlierStatus = getDocumentStatus({
    direction: "outgoing",
    createdAt: delivery.createdAt,
    deliveries: [delivery],
    deliveryStatus: delivery.status,
  });
  const earlierLabel = arrived ? t`Delivered` : unknown ? t`Unknown outcome` : t`Failed`;

  useEffect(() => {
    if (!open || !isEmail || !activeTeam?.id) return;
    let cancelled = false;
    client[":teamId"].documents[":documentId"].deliveries[":deliveryId"].retry
      .$get({ param: { teamId: activeTeam.id, documentId: document.id, deliveryId: delivery.id } })
      .then(async (response) => {
        const json = (await response.json()) as { success: boolean; defaultEmailContent?: boolean };
        if (!cancelled && json.success) setDefaultEmailContent(json.defaultEmailContent === true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, isEmail, activeTeam?.id, document.id, delivery.id]);

  const setOpen = (next: boolean) => {
    if (!next && isRunning) return;
    onOpenChange(next);
  };

  const handleConfirm = async () => {
    if (isRunning || (needsAcknowledgement && !acknowledged) || !activeTeam?.id) return;
    setError(null);
    setIsRunning(true);
    try {
      const response = await client[":teamId"].documents[":documentId"].deliveries[":deliveryId"].retry.$post(
        { param: { teamId: activeTeam.id, documentId: document.id, deliveryId: delivery.id } },
        { headers: { "Idempotency-Key": idempotencyKey } }
      );
      const json = (await response.json()) as
        | { success: true; delivery: DeliverySummary }
        | { success: false; errors: Record<string, string[]> };
      if (!json.success) {
        setError(stringifyActionFailure(json.errors));
        return;
      }
      if (json.delivery.status === "failed") {
        toast.error(t`The retry was refused: ${json.delivery.failure?.message ?? t`no reason given`}`);
      } else {
        toast.success(isEmail ? t`Email sent again` : t`Sent again over Peppol`);
      }
      onRetried(json.delivery);
      onOpenChange(false);
    } catch {
      setError(t`Something went wrong. Try again.`);
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(isOpen) => {
        if (isOpen) return;
        // A dialog opened again is a new, deliberate request with a key of its own.
        setAcknowledged(false);
        setError(null);
        setIdempotencyKey(crypto.randomUUID());
        setDefaultEmailContent(false);
      }}
    >
      <AlertDialogContent className="sm:max-w-md">
        <AlertDialogHeader>
          <p className="font-mono text-xs tracking-wide text-muted-foreground uppercase">{eyebrow}</p>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>

        <dl className="flex flex-col divide-y border-y text-sm">
          <div className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-muted-foreground">{t`Channel`}</dt>
            <dd>{isEmail ? t`Email` : "Peppol"}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-muted-foreground">{isEmail ? t`Address` : t`Recipient`}</dt>
            <dd className="truncate font-mono text-xs">{delivery.address}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-muted-foreground">{t`Earlier delivery`}</dt>
            <dd>
              <StatusLabel {...getDocumentStatusPixel(earlierStatus)} className="font-normal">
                {earlierLabel} · <DateTime value={delivery.statusChangedAt} format="eventTime" />
              </StatusLabel>
            </dd>
          </div>
        </dl>

        {isEmail && defaultEmailContent && (
          <p className="text-xs text-muted-foreground">
            {t`This document was sent before its email's own subject, text and attachments were kept, so the email is sent again with the default ones.`}
          </p>
        )}

        {needsAcknowledgement && (
          <label
            htmlFor={checkboxId}
            className="flex cursor-pointer items-start gap-3 rounded-lg border border-warning-line bg-warning-soft p-3"
          >
            <Checkbox
              id={checkboxId}
              checked={acknowledged}
              onCheckedChange={(checked) => setAcknowledged(checked === true)}
              disabled={isRunning}
              className="mt-0.5"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-medium">{warning}</span>
              <span className="text-xs text-muted-foreground">{hint}</span>
            </span>
          </label>
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <AlertDialogFooter className="items-center sm:justify-between">
          <p className="text-xs text-muted-foreground sm:max-w-48">{billing}</p>
          <div className="flex gap-2">
            <AlertDialogCancel disabled={isRunning}>{t`Cancel`}</AlertDialogCancel>
            <Button onClick={handleConfirm} disabled={isRunning || (needsAcknowledgement && !acknowledged)}>
              {isRunning && <Spinner aria-hidden />}
              {confirmLabel}
            </Button>
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
