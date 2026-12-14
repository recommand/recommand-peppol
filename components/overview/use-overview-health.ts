export type FailingWebhook = {
  ruleId: string;
  ruleName: string;
  url: string;
  failingSince: string;
  lastResponseStatus: number | null;
  lastError: string | null;
};

export type WebhookHealth = { webhooks: number; failing: FailingWebhook[] };
