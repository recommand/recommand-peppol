export type FailingWebhook = {
  ruleId: string;
  ruleName: string;
  url: string;
  failingSince: string;
  lastResponseStatus: number | null;
  lastError: string | null;
};

export type WebhookHealth = { webhooks: number; failing: FailingWebhook[] };

/** The team's failed rule deliveries (webhooks and emails) of the last 30 days, tests left out. */
export type FailedRuleDeliveries = {
  total: number;
  first: { ruleName: string; target: string | null }[];
  /** Where the count starts, as the delivery log link filters it. */
  since: string;
};
