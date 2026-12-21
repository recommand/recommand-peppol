import type { StatusPixel } from "@core/components/ui/status-pixel";
import type { useTranslation } from "@core/hooks/use-translation";
import type { TransmittedDocumentWithoutBody } from "@peppol/data/transmitted-documents";
import { getDeliveryFailureText, getDocumentStatus } from "@peppol/lib/client/document-status";
import type { ComponentProps } from "react";

export type TimelineEvent = {
  key: string;
  label: string;
  detail?: string;
  at: Date;
  pixel: ComponentProps<typeof StatusPixel>;
  attention?: boolean;
};

/**
 * What happened to a document, in order: for an outgoing one its creation,
 * validation and each delivery; for an incoming one its receipt, validation and
 * when it was read.
 */
export function buildDocumentTimeline(
  document: TransmittedDocumentWithoutBody,
  t: ReturnType<typeof useTranslation>["t"]
): TimelineEvent[] {
  const createdAt = new Date(document.createdAt);
  const done = { shape: "filled", tone: "normal" } as const;
  const events: TimelineEvent[] = [];

  if (document.direction === "incoming") {
    // An incoming document that did not come over Peppol was imported from a file or an email.
    events.push(
      document.sentOverPeppol
        ? { key: "received", label: t`Received over Peppol`, detail: document.senderId, at: createdAt, pixel: done }
        : { key: "received", label: t`Imported`, at: createdAt, pixel: done },
    );
    if (document.validation && document.validation.result !== "not_supported") {
      events.push(validationEvent(document.validation, createdAt, t));
    }
    if (document.readAt) {
      events.push({ key: "read", label: t`Marked as read`, at: new Date(document.readAt), pixel: done });
    }
    return events;
  }

  events.push({ key: "created", label: t`Created`, at: createdAt, pixel: done });
  if (document.validation && document.validation.result !== "not_supported") {
    events.push(validationEvent(document.validation, createdAt, t));
  }

  const deliveries = document.deliveries ?? [];
  for (const delivery of deliveries) {
    const channel = delivery.channel === "peppol" ? "Peppol" : t`email`;
    const at = new Date(delivery.statusChangedAt);
    if (delivery.status === "delivered") {
      events.push({
        key: delivery.id,
        label: t`Delivered over ${channel}`,
        detail: delivery.address,
        at,
        pixel: { shape: "filled", tone: "positive" },
      });
    } else if (delivery.status === "failed") {
      const text = getDeliveryFailureText(t, delivery.failure?.category ?? "other");
      events.push({
        key: delivery.id,
        label: t`Not delivered over ${channel}`,
        detail: [text.title, delivery.failure?.providerCode].filter(Boolean).join(" · "),
        at,
        pixel: { shape: "filled", tone: "attention" },
        attention: true,
      });
    } else {
      const status = getDocumentStatus({ ...document, deliveries: [delivery], deliveryStatus: "pending" });
      events.push({
        key: delivery.id,
        label: t`Sent over ${channel}`,
        detail:
          status === "unknown"
            ? t`No confirmation from the recipient's side yet`
            : t`Waiting for the recipient's side to confirm`,
        at,
        pixel: status === "unknown" ? { shape: "unknown" } : { shape: "half", tone: "normal" },
      });
    }
  }

  if (deliveries.length === 0 && (document.sentOverPeppol || document.sentOverEmail)) {
    events.push({
      key: "sent",
      label: document.sentOverPeppol ? t`Sent over Peppol` : t`Sent by email`,
      detail: t`No delivery records for this document`,
      at: createdAt,
      pixel: { shape: "unknown" },
    });
  }

  return events;
}

function validationEvent(
  validation: NonNullable<TransmittedDocumentWithoutBody["validation"]>,
  at: Date,
  t: ReturnType<typeof useTranslation>["t"]
): TimelineEvent {
  if (validation.result === "valid") {
    return { key: "validated", label: t`Validated`, at, pixel: { shape: "filled", tone: "normal" } };
  }
  if (validation.result === "invalid") {
    const count = validation.errors.length;
    return {
      key: "validated",
      label: count === 1 ? t`Validation found 1 error` : t`Validation found ${count} errors`,
      detail: validation.errors[0]?.ruleCode ?? undefined,
      at,
      pixel: { shape: "filled", tone: "attention" },
      attention: true,
    };
  }
  return { key: "validated", label: t`Could not be validated`, at, pixel: { shape: "unknown" } };
}
