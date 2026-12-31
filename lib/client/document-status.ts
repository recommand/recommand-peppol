import type { TranslationFunction } from "@core/lib/translations";
import {
  currentDeliveries,
  type DeliveryFailureCategory,
  type DeliverySummary,
} from "@peppol/data/deliveries/model";

/**
 * Where a document stands, as the documents view shows it:
 *
 * - `received`: an incoming document;
 * - `delivered`: an outgoing document that arrived on at least one channel, or
 *   one handed to a channel before deliveries were recorded;
 * - `failed`: an outgoing document one of whose deliveries failed;
 * - `sending`: an outgoing document whose channel has not yet confirmed arrival;
 * - `unknown`: an outgoing document still unconfirmed after `UNKNOWN_OUTCOME_AFTER_MS`;
 * - `notSent`: an outgoing document that was never handed to a channel, such as
 *   a filed report.
 */
export type DocumentStatus = "received" | "delivered" | "failed" | "sending" | "unknown" | "notSent";

export const DOCUMENT_STATUSES: DocumentStatus[] = ["delivered", "sending", "unknown", "notSent", "failed", "received"];

/** Most deliveries are confirmed within minutes; past this, the outcome is called unknown. */
export const UNKNOWN_OUTCOME_AFTER_MS = 4 * 60 * 60 * 1000;

type StatusInput = {
  direction: "incoming" | "outgoing";
  createdAt: Date | string;
  sentOverPeppol?: boolean;
  sentOverEmail?: boolean;
  deliveries?: DeliverySummary[] | null;
  deliveryStatus?: "pending" | "delivered" | "failed" | null;
};

export function getDocumentStatus(document: StatusInput, now = Date.now()): DocumentStatus {
  if (document.direction === "incoming") return "received";
  const deliveries = document.deliveries ?? [];
  // A failure that a later retry to the same address replaced no longer counts.
  const latest = currentDeliveries(deliveries);
  if (latest.some((delivery) => delivery.status === "failed")) return "failed";
  if (document.deliveryStatus === "delivered") return "delivered";
  if (document.deliveryStatus === "pending") {
    // Counted from the latest transmission, so a retry starts its own wait.
    const pending = latest.filter((delivery) => delivery.status === "pending");
    const since = Math.max(
      new Date(document.createdAt).getTime(),
      ...pending.map((delivery) => new Date(delivery.createdAt).getTime())
    );
    return now - since > UNKNOWN_OUTCOME_AFTER_MS ? "unknown" : "sending";
  }
  if (deliveries.length === 0) {
    // Before deliveries were recorded, a send only succeeded once the channel
    // accepted the document.
    return document.sentOverPeppol || document.sentOverEmail ? "delivered" : "notSent";
  }
  return "unknown";
}

/** The status pixel for a status: its shape says how far it is, its tone whether it is in order. */
export function getDocumentStatusPixel(status: DocumentStatus): {
  shape: "filled" | "half" | "outline" | "unknown";
  tone: "normal" | "positive" | "attention";
} {
  switch (status) {
    case "delivered":
      return { shape: "filled", tone: "positive" };
    case "failed":
      return { shape: "filled", tone: "attention" };
    case "sending":
      return { shape: "half", tone: "normal" };
    case "unknown":
      return { shape: "unknown", tone: "normal" };
    case "notSent":
      return { shape: "outline", tone: "normal" };
    case "received":
      return { shape: "filled", tone: "normal" };
  }
}

export function getDocumentStatusLabel(t: TranslationFunction, status: DocumentStatus): string {
  const labels: Record<DocumentStatus, string> = {
    delivered: t("Delivered"),
    failed: t("Failed"),
    sending: t("Sending"),
    unknown: t("Unknown outcome"),
    notSent: t("Not sent"),
    received: t("Received"),
  };
  return labels[status];
}

/** A short title and an explanation for why a delivery failed. */
export function getDeliveryFailureText(
  t: TranslationFunction,
  category: DeliveryFailureCategory
): { title: string; explanation: string } {
  switch (category) {
    case "recipient_not_found":
      return {
        title: t("Recipient not found"),
        explanation: t("The address is not registered on the network, or the mailbox does not exist. Check the recipient before sending again."),
      };
    case "document_not_supported":
      return {
        title: t("Document type not accepted"),
        explanation: t("The recipient is registered, but does not receive this type of document over Peppol. Send it by email instead."),
      };
    case "validation":
      return {
        title: t("Refused by a validation rule"),
        explanation: t("The document broke a rule of its format. Correct it and send it again."),
      };
    case "transport":
      return {
        title: t("Receiver access point unreachable"),
        explanation: t("The document could not be transmitted to the recipient's access point. Nothing was delivered, so sending it again is safe."),
      };
    case "recipient_rejected":
      return {
        title: t("Refused by the recipient"),
        explanation: t("The recipient or their server refused the document."),
      };
    case "duplicate":
      return {
        title: t("Duplicate document"),
        explanation: t("The recipient already received a document with the same identifiers."),
      };
    default:
      return {
        title: t("Delivery failed"),
        explanation: t("The document did not reach the recipient."),
      };
  }
}
