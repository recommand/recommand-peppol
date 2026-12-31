import type { RulesApi } from "@core/api/rules";
import { useHasPermission } from "@core/hooks/user";
import { rc } from "@recommand/lib/client";
import { useEffect, useState } from "react";

const rulesClient = rc<RulesApi>("core");

export type FailingWebhook = {
  ruleId: string;
  ruleName: string;
  url: string;
  failingSince: string;
  lastResponseStatus: number | null;
  lastError: string | null;
};

export type WebhookHealth = { webhooks: number; failing: FailingWebhook[] };


/**
 * Whether the team's webhooks reach their endpoints. They belong to the team, so
 * no company filter applies. Null while loading or when it could not be loaded,
 * and for who may not see the team's rules.
 */
export function useWebhookHealth(teamId: string): { health: WebhookHealth | null; isLoading: boolean } {
  const [health, setHealth] = useState<WebhookHealth | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const canRead = useHasPermission("core.rules.read");

  useEffect(() => {
    if (!teamId) return;
    if (!canRead) {
      setHealth(null);
      setIsLoading(false);
      return;
    }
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
  }, [teamId, canRead]);

  return { health, isLoading };
}
