import { StatusPixel } from "@core/components/ui/status-pixel";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";
import { currentDeliveries } from "@peppol/data/deliveries/model";
import type { TransmittedDocumentWithoutBody } from "@peppol/data/transmitted-documents";
import {
  getDeliveryFailureText,
  getDocumentStatus,
  getDocumentStatusLabel,
  getDocumentStatusPixel,
} from "@peppol/lib/client/document-status";
import type { ComponentProps } from "react";

type RecipientsInput = Pick<
  TransmittedDocumentWithoutBody,
  "direction" | "createdAt" | "receiverId" | "emailRecipients" | "sentOverPeppol" | "sentOverEmail" | "deliveries"
>;

type Recipient = {
  key: string;
  channel: "peppol" | "email";
  address: string;
  label: string;
  detail?: string;
  pixel: ComponentProps<typeof StatusPixel>;
  attention?: boolean;
};

/**
 * The channels an outgoing document went out on, for the documents list:
 * "Peppol", "Email", "Email (3)" or "Peppol + email". Null when it was not
 * handed to any channel. Incoming documents arrive over Peppol.
 */
export function getDocumentChannelLabel(
  document: RecipientsInput,
  t: ReturnType<typeof useTranslation>["t"]
): string | null {
  if (document.direction === "incoming") return "Peppol";
  // A retry to an address is not another recipient.
  const deliveries = currentDeliveries(document.deliveries ?? []);
  const peppol =
    deliveries.length > 0 ? deliveries.some((delivery) => delivery.channel === "peppol") : document.sentOverPeppol;
  const emails =
    deliveries.length > 0
      ? deliveries.filter((delivery) => delivery.channel === "email").length
      : document.sentOverEmail
        ? Math.max(1, document.emailRecipients?.length ?? 0)
        : 0;
  const email = emails === 0 ? null : emails === 1 ? t`Email` : t`Email (${emails})`;
  if (peppol && email) return t`Peppol + email`;
  return peppol ? "Peppol" : email;
}

/** Every recipient of an outgoing document, with where its delivery stands. */
export function DeliveryRecipients({ document, className }: { document: RecipientsInput; className?: string }) {
  const { t } = useTranslation();
  const recipients = getRecipients(document, t);

  if (recipients.length === 0) {
    return <p className={cn("text-sm text-muted-foreground", className)}>{t`Not sent to anyone`}</p>;
  }

  return (
    <ul className={cn("flex flex-col gap-2.5", className)}>
      {recipients.map((recipient) => (
        <li key={recipient.key} className="flex items-start gap-2.5">
          <StatusPixel {...recipient.pixel} className="mt-1.5 shrink-0" />
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-mono text-sm" title={recipient.address}>
              {recipient.address}
            </span>
            <span
              className={cn("text-xs", recipient.attention ? "text-warning-foreground" : "text-muted-foreground")}
            >
              {[recipient.channel === "peppol" ? "Peppol" : t`Email`, recipient.label, recipient.detail]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function getRecipients(document: RecipientsInput, t: ReturnType<typeof useTranslation>["t"]): Recipient[] {
  // Where it stands with each address: the latest delivery to it. The timeline has the rest.
  const deliveries = currentDeliveries(document.deliveries ?? []);
  if (deliveries.length > 0) {
    return deliveries.map((delivery) => {
      const status = getDocumentStatus({
        direction: "outgoing",
        createdAt: document.createdAt,
        deliveries: [delivery],
        deliveryStatus: delivery.status,
      });
      return {
        key: delivery.id,
        channel: delivery.channel,
        address: delivery.address,
        label: getDocumentStatusLabel(t, status),
        detail:
          delivery.status === "failed"
            ? getDeliveryFailureText(t, delivery.failure?.category ?? "other").title
            : undefined,
        pixel: getDocumentStatusPixel(status),
        attention: delivery.status === "failed",
      };
    });
  }

  // Sent before deliveries were recorded: the addresses it went to, without an outcome.
  const legacy = { label: t`Sent`, detail: t`no delivery record`, pixel: { shape: "unknown" } as const };
  return [
    ...(document.sentOverPeppol && document.receiverId
      ? [{ key: `peppol-${document.receiverId}`, channel: "peppol" as const, address: document.receiverId, ...legacy }]
      : []),
    ...(document.sentOverEmail
      ? (document.emailRecipients ?? []).map((address) => ({
          key: `email-${address}`,
          channel: "email" as const,
          address,
          ...legacy,
        }))
      : []),
  ];
}
