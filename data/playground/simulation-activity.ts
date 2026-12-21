import { getEventTypeDefinition } from "@core/data/rules/events";
import { ruleActionDeliveries, rules } from "@core/db/schema";
import { eventEnvelopeSchema, type EventEnvelope } from "@core/lib/rules/types";
import { playgroundSimulations } from "@peppol/db/schema";
import { UserFacingError } from "@peppol/utils/util";
import { db } from "@recommand/db";
import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { assertCanSimulate } from "./simulations";

export type SimulationRuleDelivery = {
  id: string;
  ruleId: string;
  ruleName: string;
  actionType: "webhook" | "email";
  /** Where it goes: a webhook's host and path, without its query, or an email's recipients. */
  target: string | null;
  status: "pending" | "in_flight" | "succeeded" | "failed" | "giving_up";
  attempts: number;
  lastResponseStatus: number | null;
  lastError: string | null;
  processedAt: Date | null;
};

export type SimulationEvent = {
  eventId: string;
  /** The event as rules know it, such as `peppol.document.received.v1`. */
  type: string;
  /** The webhook event name, such as `document.received`, or null for an event webhooks do not carry. */
  webhookEventType: string | null;
  createdAt: string;
  /** The JSON body a webhook of the event receives; the event's own payload when webhooks do not carry it. */
  body: Record<string, unknown>;
  /** What the team's rules did with the event, in the order they did it. */
  deliveries: SimulationRuleDelivery[];
};

export type SimulationActivity = {
  /** Whether the team's rules ran for the simulation. */
  runRules: boolean;
  events: SimulationEvent[];
};

/**
 * What a simulation set off: each event it published, with the body a webhook of it
 * receives, and what the team's rules did with each event (its webhooks and emails,
 * and how each went).
 *
 * A simulation keeps the events it published, so an event no rule acted on is still
 * shown. A simulation run before it kept them has only its rules' deliveries to go
 * on: those are found through its document, and an event no rule acted on is
 * missing.
 */
export async function getSimulationActivity(teamId: string, simulationId: string): Promise<SimulationActivity> {
  await assertCanSimulate(teamId);
  const [simulation] = await db
    .select({
      documentId: playgroundSimulations.documentId,
      webhookEvents: playgroundSimulations.webhookEvents,
      events: playgroundSimulations.events,
      runRules: playgroundSimulations.runRules,
    })
    .from(playgroundSimulations)
    .where(and(eq(playgroundSimulations.teamId, teamId), eq(playgroundSimulations.id, simulationId)));
  if (!simulation) {
    throw new UserFacingError("Simulation not found in this team.");
  }

  const recorded = simulation.events.map(toEnvelope).filter((event): event is EventEnvelope => event !== null);
  if (recorded.length > 0) {
    const deliveries = await ruleDeliveries(
      teamId,
      inArray(
        ruleActionDeliveries.eventId,
        recorded.map((event) => event.id),
      ),
    );
    return {
      runRules: simulation.runRules,
      events: recorded.map((event) => ({
        ...describeEvent(event),
        deliveries: deliveries.filter((delivery) => delivery.eventId === event.id).map((delivery) => delivery.delivery),
      })),
    };
  }

  if (!simulation.documentId || simulation.webhookEvents.length === 0) {
    return { runRules: simulation.runRules, events: [] };
  }
  const deliveries = await ruleDeliveries(
    teamId,
    sql`${ruleActionDeliveries.payload}->>'aggregateId' = ${simulation.documentId}`,
  );
  const events = new Map<string, SimulationEvent>();
  for (const { event: stored, delivery } of deliveries) {
    const event = toEnvelope(stored);
    if (!event) continue;
    const described = describeEvent(event);
    // The document's later events, such as a label, are not the simulation's.
    if (!described.webhookEventType || !simulation.webhookEvents.includes(described.webhookEventType)) continue;
    const entry = events.get(event.id) ?? { ...described, deliveries: [] };
    entry.deliveries.push(delivery);
    events.set(event.id, entry);
  }
  return { runRules: simulation.runRules, events: [...events.values()] };
}

/** The team's rule deliveries that match `condition`, through its rules so the rule index is used. */
async function ruleDeliveries(teamId: string, condition: SQL) {
  const rows = await db
    .select({
      id: ruleActionDeliveries.id,
      ruleId: ruleActionDeliveries.ruleId,
      ruleName: rules.name,
      actions: rules.actions,
      actionIndex: ruleActionDeliveries.actionIndex,
      actionType: ruleActionDeliveries.actionType,
      eventId: ruleActionDeliveries.eventId,
      event: ruleActionDeliveries.payload,
      status: ruleActionDeliveries.status,
      attempts: ruleActionDeliveries.attempts,
      lastResponseStatus: ruleActionDeliveries.lastResponseStatus,
      lastError: ruleActionDeliveries.lastError,
      processedAt: ruleActionDeliveries.processedAt,
    })
    .from(ruleActionDeliveries)
    .innerJoin(rules, eq(rules.id, ruleActionDeliveries.ruleId))
    .where(
      and(
        eq(rules.teamId, teamId),
        eq(ruleActionDeliveries.teamId, teamId),
        inArray(ruleActionDeliveries.actionType, ["webhook", "email"]),
        condition,
      ),
    )
    .orderBy(asc(ruleActionDeliveries.createdAt), asc(ruleActionDeliveries.id));
  return rows.map((row) => ({
    eventId: row.eventId,
    event: row.event,
    delivery: {
      id: row.id,
      ruleId: row.ruleId,
      ruleName: row.ruleName,
      actionType: row.actionType === "email" ? "email" : "webhook",
      target: actionTarget(row.actions, row.actionIndex),
      status: row.status,
      attempts: row.attempts,
      lastResponseStatus: row.lastResponseStatus,
      lastError: row.lastError,
      processedAt: row.processedAt,
    } satisfies SimulationRuleDelivery,
  }));
}

function toEnvelope(stored: unknown): EventEnvelope | null {
  const parsed = eventEnvelopeSchema.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

/** An event's names and the body a webhook of it receives, as the delivery worker builds it. */
function describeEvent(event: EventEnvelope): Omit<SimulationEvent, "deliveries"> {
  const webhook = getEventTypeDefinition(event.type)?.webhook;
  const body = webhook ? webhook.project(event) : event.payload;
  return {
    eventId: event.id,
    type: event.type,
    webhookEventType: webhook?.eventType ?? null,
    createdAt: event.createdAt,
    // Through JSON, as the worker sends it, so dates read as they arrive.
    body: JSON.parse(JSON.stringify(body ?? {})) as Record<string, unknown>,
  };
}

/**
 * Where a rule's action goes: the host and path a webhook posts to, or the addresses
 * an email goes to. A webhook's query can hold a token, so it is left out.
 */
function actionTarget(actions: unknown, actionIndex: number): string | null {
  const action = Array.isArray(actions)
    ? (actions[actionIndex] as { type?: unknown; config?: { url?: unknown; to?: unknown } } | undefined)
    : undefined;
  if (action?.type === "email") {
    const to = action.config?.to;
    return Array.isArray(to) && to.every((address) => typeof address === "string") ? to.join(", ") : null;
  }
  const url = action?.config?.url;
  if (typeof url !== "string") return null;
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return null;
  }
}
