import { useTranslation } from "@core/hooks/use-translation";
import type { DeliverySummary } from "@peppol/data/deliveries/model";
import { getDeliveryFailureText } from "@peppol/lib/client/document-status";

/** Why a delivery failed and what to do about it, with the channel and address it went to. */
export function DeliveryFailureCallout({ delivery }: { delivery: DeliverySummary }) {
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
    </div>
  );
}
