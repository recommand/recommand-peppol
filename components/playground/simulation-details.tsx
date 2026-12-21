import { CodeBlock } from "@core/components/code-block";
import { DateTime } from "@core/components/date-time";
import type { RuleDeliveryDto } from "@core/components/rules/types";
import { Badge } from "@core/components/ui/badge";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { useTranslation } from "@core/hooks/use-translation";
import type { TranslationFunction } from "@core/lib/translations";
import { cn } from "@core/lib/utils";
import { getDeliveryDisplay } from "@peppol/components/rules/rules-data";
import {
  simulationsClient,
  type SimulationActivity,
  type SimulationEvent,
  type SimulationRuleDelivery,
} from "@peppol/lib/client/playground-simulations";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

/** While a rule delivery is still under way, its activity is asked for again this often. */
const REFRESH_INTERVAL_MS = 3000;
/** And at most this many times, so a delivery that never settles does not keep the page busy. */
const MAX_REFRESHES = 40;

const isUnderWay = (delivery: SimulationRuleDelivery) =>
  delivery.status === "pending" || delivery.status === "in_flight" || delivery.status === "failed";

/**
 * What a simulation set off: its events and what the team's rules did with them.
 * `null` while it loads. Asked for again while a delivery is under way.
 */
export function useSimulationActivity(teamId: string, simulationId: string) {
  const { t } = useTranslation();
  const [activity, setActivity] = useState<SimulationActivity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refreshes = useRef(0);

  const load = useCallback(async () => {
    try {
      const response = await simulationsClient[":teamId"].playground.simulations[":simulationId"].activity.$get({
        param: { teamId, simulationId },
      });
      const json = await response.json();
      if (!json.success) {
        setError(stringifyActionFailure(json.errors));
        return;
      }
      setError(null);
      setActivity({ runRules: json.runRules, events: json.events });
    } catch (cause) {
      console.error(cause);
      setError(t`What the simulation set off could not be loaded.`);
    }
  }, [teamId, simulationId, t]);

  useEffect(() => {
    setActivity(null);
    setError(null);
    refreshes.current = 0;
    load();
  }, [load]);

  const underWay = activity?.events.some((event) => event.deliveries.some(isUnderWay)) ?? false;
  useEffect(() => {
    if (!underWay || refreshes.current >= MAX_REFRESHES) return;
    const timer = setTimeout(() => {
      refreshes.current += 1;
      load();
    }, REFRESH_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [underWay, activity, load]);

  return { activity, error };
}

/** What a set of rule deliveries sent and how far they got. */
export type DeliveryCounts = {
  webhooks: number;
  emails: number;
  /** Deliveries whose last attempt failed, retried or not. */
  failing: number;
  /** Deliveries not made yet. */
  pending: number;
  /** Deliveries that are not settled: not made yet, or failed and retried. */
  underWay: number;
};

/** A rule that acted on an event, with what it sent for it. */
export type RuleActivity = DeliveryCounts & { id: string; name: string; deliveries: SimulationRuleDelivery[] };

export function countDeliveries(deliveries: SimulationRuleDelivery[]): DeliveryCounts {
  return {
    webhooks: deliveries.filter((delivery) => delivery.actionType === "webhook").length,
    emails: deliveries.filter((delivery) => delivery.actionType === "email").length,
    failing: deliveries.filter((delivery) => delivery.status === "failed" || delivery.status === "giving_up").length,
    pending: deliveries.filter((delivery) => delivery.status === "pending" || delivery.status === "in_flight").length,
    underWay: deliveries.filter(isUnderWay).length,
  };
}

/** The rules behind a set of deliveries, in the order they first acted, each with its own deliveries. */
export function groupByRule(deliveries: SimulationRuleDelivery[]): RuleActivity[] {
  const rules = new Map<string, { name: string; deliveries: SimulationRuleDelivery[] }>();
  for (const delivery of deliveries) {
    const rule = rules.get(delivery.ruleId) ?? { name: delivery.ruleName, deliveries: [] };
    rule.deliveries.push(delivery);
    rules.set(delivery.ruleId, rule);
  }
  return [...rules].map(([id, rule]) => ({ id, ...rule, ...countDeliveries(rule.deliveries) }));
}

/** "1 rule ran", "2 rules ran" or "No rule ran". */
export function describeRules(count: number, t: TranslationFunction) {
  return count === 0 ? t`No rule ran` : count === 1 ? t`1 rule ran` : t`${count} rules ran`;
}

/** What was sent and how far it got, such as "2 webhooks, 1 email · 1 failing, 2 pending". */
function DeliverySummary({ counts }: { counts: DeliveryCounts }) {
  const { t } = useTranslation();
  const sent = [
    counts.webhooks === 1 ? t`1 webhook` : counts.webhooks > 1 ? t`${counts.webhooks} webhooks` : null,
    counts.emails === 1 ? t`1 email` : counts.emails > 1 ? t`${counts.emails} emails` : null,
  ].filter(Boolean);
  const settled = counts.failing === 0 && counts.pending === 0;
  return (
    <>
      {sent.join(", ")}
      {" · "}
      {counts.failing > 0 && <span className="text-warning-foreground">{t`${counts.failing} failing`}</span>}
      {counts.failing > 0 && counts.pending > 0 && ", "}
      {counts.pending > 0 && t`${counts.pending} pending`}
      {settled && (counts.webhooks + counts.emails === 1 ? t`delivered` : t`all delivered`)}
    </>
  );
}

function RuleLink({ rule, className }: { rule: RuleActivity; className?: string }) {
  return (
    <Link to={`/webhooks/${rule.id}`} className={cn("text-foreground underline-offset-4 hover:underline", className)}>
      {rule.name}
    </Link>
  );
}

/** The rules that acted on an event, one line each: what the rule sent and how far that got. */
export function EventRulesSummary({ rules }: { rules: RuleActivity[] }) {
  return (
    <ul className="flex flex-col gap-0.5">
      {rules.map((rule) => (
        <li key={rule.id} className="min-w-0">
          <RuleLink rule={rule} />
          {" · "}
          <DeliverySummary counts={rule} />
        </li>
      ))}
    </ul>
  );
}

/**
 * An event in full: each delivery of each rule that acted on it, with where it went
 * and how it ended, then the body a webhook of the event receives.
 */
export function EventDetails({ event, rules }: { event: SimulationEvent; rules: RuleActivity[] }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3 pt-1">
      {rules.map((rule) => (
        <div key={rule.id} className="flex flex-col gap-1.5">
          <RuleLink rule={rule} className="self-start font-medium" />
          <ul className="flex flex-col gap-1.5">
            {rule.deliveries.map((delivery) => (
              <DeliveryRow key={delivery.id} delivery={delivery} />
            ))}
          </ul>
        </div>
      ))}
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium">{event.webhookEventType ? t`Webhook body` : t`Event payload`}</span>
        <CodeBlock code={JSON.stringify(event.body, null, 2)} copyable />
      </div>
    </div>
  );
}

function DeliveryRow({ delivery }: { delivery: SimulationRuleDelivery }) {
  const { t } = useTranslation();
  const display = getDeliveryDisplay(delivery as unknown as RuleDeliveryDto, t);
  return (
    <li className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <Badge variant="tag">{delivery.actionType === "webhook" ? t`Webhook` : t`Email`}</Badge>
          {delivery.target && (
            <span className="truncate font-mono text-xs text-foreground" title={delivery.target}>
              {delivery.target}
            </span>
          )}
        </div>
        {(delivery.processedAt || delivery.attempts > 1) && (
          <span className="text-xs text-muted-foreground">
            {delivery.processedAt && <DateTime value={delivery.processedAt} format="eventTime" />}
            {delivery.attempts > 1 && `${delivery.processedAt ? " · " : ""}${t`${delivery.attempts} attempts`}`}
          </span>
        )}
        {delivery.lastError && delivery.status !== "succeeded" && (
          <span className="text-xs text-warning-foreground">{delivery.lastError}</span>
        )}
      </div>
      <StatusLabel
        shape={display.shape}
        tone={display.tone}
        className={cn("shrink-0 text-sm font-normal whitespace-nowrap", display.mono && "font-mono")}
      >
        {display.label}
      </StatusLabel>
    </li>
  );
}
