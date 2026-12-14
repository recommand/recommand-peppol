import type { RuleDeliveryOutcome } from "@core/components/rules/types";

/** A rule delivery as the Delivery log lists it (see `data/delivery-log.ts`). */
export type DeliveryLogEntryDto = {
  type: DeliveryLogType;
  id: string;
  outcome: RuleDeliveryOutcome;
  status: "pending" | "in_flight" | "succeeded" | "failed" | "giving_up";
  target: string | null;
  documentId: string | null;
  document: {
    id: string;
    direction: "incoming" | "outgoing";
    type: string;
    number: string | null;
    counterparty: string | null;
  } | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  ruleId: string;
  ruleName: string;
  actionIndex: number;
  eventType: string;
  aggregateType: string | null;
  aggregateId: string | null;
  httpStatus: number | null;
  durationMs: number | null;
  attempts: number;
  maxAttempts: number;
  retryAt: string;
  isTest: boolean;
};

/** What a rule delivery sent: a webhook or an email. */
export const DELIVERY_LOG_TYPES = ["webhook", "email"] as const;
export type DeliveryLogType = (typeof DELIVERY_LOG_TYPES)[number];
export const DELIVERY_LOG_OUTCOMES = ["failed", "pending", "succeeded"] as const;

/** The Delivery log with filters, as a link: `/delivery-log?type=webhook&outcome=failed`. */
export function deliveryLogHref(filter: {
  type?: DeliveryLogType;
  outcome?: RuleDeliveryOutcome;
  rule?: string;
  document?: string;
  /** Only deliveries created from this time (ISO 8601). */
  since?: string;
  /** Only tests (true) or only real events (false). */
  test?: boolean;
  delivery?: string;
}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filter)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const search = params.toString();
  return search ? `/delivery-log?${search}` : "/delivery-log";
}
