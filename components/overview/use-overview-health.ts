import type { RulesApi } from "@core/api/rules";
import type { Overview } from "@peppol/api/overview";
import { rc } from "@recommand/lib/client";
import { useEffect, useState } from "react";

const rulesClient = rc<RulesApi>("core");
const overviewClient = rc<Overview>("peppol");

export type FailingWebhook = {
  ruleId: string;
  ruleName: string;
  url: string;
  failingSince: string;
  lastResponseStatus: number | null;
  lastError: string | null;
};

export type WebhookHealth = { webhooks: number; failing: FailingWebhook[] };

export type IntegrationHealth = {
  peppol: { deliveries: number; delivered: number; pending: number; failed: number; transportFailures: number };
  frenchReporting: {
    declarants: number;
    today: { total: number; filed: number; pending: number; rejected: number };
  };
};

/**
 * Whether the team's webhooks reach their endpoints. They belong to the team, so
 * no company filter applies. Null while loading or when it could not be loaded.
 */
export function useWebhookHealth(teamId: string): { health: WebhookHealth | null; isLoading: boolean } {
  const [health, setHealth] = useState<WebhookHealth | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    setIsLoading(true);
    (async () => {
      try {
        const response = await rulesClient[":teamId"]["rules"]["webhook-health"].$get({ param: { teamId } });
        const json = await response.json();
        if (!cancelled) setHealth(json.success ? json.health : null);
      } catch {
        if (!cancelled) setHealth(null);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [teamId]);

  return { health, isLoading };
}

/** The team's recent Peppol deliveries and today's French filings, for the selected companies. */
export function useIntegrationHealth(
  teamId: string,
  companyIds: string[],
  timeZone: string
): { health: IntegrationHealth | null; isLoading: boolean } {
  const [health, setHealth] = useState<IntegrationHealth | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const companyKey = companyIds.join(",");

  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    setIsLoading(true);
    (async () => {
      try {
        const response = await overviewClient[":teamId"]["overview"]["health"].$get({
          param: { teamId },
          query: { companyId: companyIds, timeZone },
        });
        const json = await response.json();
        if (!cancelled) setHealth(json.success ? json.health : null);
      } catch {
        if (!cancelled) setHealth(null);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // companyKey stands in for companyIds, a new array on every render.
  }, [teamId, companyKey, timeZone]);

  return { health, isLoading };
}
