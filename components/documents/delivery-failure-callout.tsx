import { DateTime } from "@core/components/date-time";
import { Button } from "@core/components/ui/button";
import { useTranslation } from "@core/hooks/use-translation";
import type { DeliverySummary } from "@peppol/data/deliveries/model";
import { getDeliveryFailureText } from "@peppol/lib/client/document-status";

/**
 * Why a delivery failed and what to do about it, with the channel and address it went
 * to. With `onRetry`, it offers to send the document again over the same channel to
 * the same address; a retry never switches channel.
 */
export function DeliveryFailureCallout({
  delivery,
  onRetry,
}: {
  delivery: DeliverySummary;
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  const text = getDeliveryFailureText(t, delivery.failure?.category ?? "other");
  return (
    <div className="rounded-lg border border-warning-line bg-warning-soft p-4">
      <p className="font-medium text-warning-foreground">{text.title}</p>
      <p className="mt-1 text-sm text-foreground/80">{text.explanation}</p>
      {delivery.failure?.message && <p className="mt-2 text-sm text-muted-foreground">{delivery.failure.message}</p>}
      <p className="mt-2 font-mono text-xs text-muted-foreground">
        {delivery.channel === "peppol" ? "Peppol" : t`Email`} · {delivery.address}
        {delivery.failure?.providerCode ? ` · ${delivery.failure.providerCode}` : ""}
      </p>
      {onRetry && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button size="sm" onClick={onRetry} disabled={!delivery.retryable}>
            {t`Retry`}
          </Button>
          <span className="text-xs text-muted-foreground">
            {delivery.channel === "peppol"
              ? t`Again over Peppol, to the same recipient`
              : t`Again by email, to the same address`}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * Why the only delivery of a document cannot be sent again yet: its channel is still
 * asked whether it arrived. Retry becomes available when the channel answers, or
 * when the asking stops, which is only said to who may retry.
 */
export function DeliveryCheckingNote({ delivery, canRetry }: { delivery: DeliverySummary; canRetry: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-lg border bg-muted p-4 text-sm">
      <p className="font-medium">{t`Waiting for the recipient's side to confirm`}</p>
      {canRetry && (
        <p className="mt-1 text-foreground/80">
          {delivery.channel === "peppol"
            ? t`Retry becomes available when the access point reports back, or after 3 days of checking.`
            : t`Retry becomes available when the mail server reports back, or after a day of checking.`}
        </p>
      )}
      {delivery.lastCheckedAt && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t`Last checked`} <DateTime value={delivery.lastCheckedAt} format="eventTime" />
        </p>
      )}
    </div>
  );
}
