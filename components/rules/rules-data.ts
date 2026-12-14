import type { ConditionPickerOptions } from "@core/components/rules/condition-fields/types";
import { wildcardEventType } from "@core/components/rules/rule-constants";
import { flattenCondition, sortConditionRows } from "@core/components/rules/rule-helpers";
import { requestJson } from "@core/components/rules/rules-api";
import type { EventTypeDto, RuleDeliverySummaryDto, RuleDto } from "@core/components/rules/types";
import { toast } from "@core/components/ui/sonner";
import { useActiveTeam } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import type { TranslationFunction } from "@core/lib/translations";
import type { VersionedAction } from "@core/lib/rules/types";
import type { Companies } from "@peppol/api/companies";
import type { Labels } from "@peppol/api/labels";
import { rc } from "@recommand/lib/client";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useEffect, useMemo, useState } from "react";

const companiesClient = rc<Companies>("v1");
const labelsClient = rc<Labels>("v1");

/** Event type metadata with its labels, descriptions and options in the user's language. */
export function localizeEventTypes(eventTypes: EventTypeDto[], t: TranslationFunction): EventTypeDto[] {
  return eventTypes.map((eventType) => ({
    ...eventType,
    conditionFields: eventType.conditionFields.map((field) => ({
      ...field,
      label: t(field.label),
      enumOptions: field.enumValues?.map((value) => ({
        value,
        label: t(field.enumLabels?.[value] ?? value),
      })),
    })),
    email: eventType.email
      ? {
          ...eventType.email,
          attachments: eventType.email.attachments?.map((attachment) => ({
            ...attachment,
            label: t(attachment.label),
            description: attachment.description ? t(attachment.description) : undefined,
          })),
        }
      : undefined,
    ui: eventType.ui
      ? {
          label: t(eventType.ui.label),
          description: eventType.ui.description ? t(eventType.ui.description) : undefined,
          group: eventType.ui.group ? t(eventType.ui.group) : undefined,
        }
      : undefined,
  }));
}

/**
 * What a rule can be written about: the event types, and the companies and
 * labels its conditions can pick from.
 */
export function useRuleContext() {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  const [rawEventTypes, setRawEventTypes] = useState<EventTypeDto[]>([]);
  const [conditionOptions, setConditionOptions] = useState<ConditionPickerOptions>({});
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!activeTeam?.id) {
      setRawEventTypes([]);
      setConditionOptions({});
      return;
    }

    async function load(teamId: string) {
      const eventTypesRequest = requestJson(`/${teamId}/event-types`)
        .then((json) => {
          if (!json.success) throw new Error(stringifyActionFailure(json.errors));
          if (!cancelled) setRawEventTypes(json.eventTypes as EventTypeDto[]);
        })
        .catch((error) => {
          console.error(error);
          if (!cancelled) toast.error(t`Failed to load rules and event metadata`);
        });

      const optionsRequest = (async () => {
        try {
          const [companiesResponse, labelsResponse] = await Promise.all([
            companiesClient[":teamId"].companies.$get({ param: { teamId }, query: {} }),
            labelsClient[":teamId"].labels.$get({ param: { teamId } }),
          ]);
          const [companiesJson, labelsJson] = await Promise.all([
            companiesResponse.json(),
            labelsResponse.json(),
          ]);
          if (!companiesJson.success || !Array.isArray(companiesJson.companies)) {
            throw new Error("Invalid companies response");
          }
          if (!labelsJson.success || !Array.isArray(labelsJson.labels)) {
            throw new Error("Invalid labels response");
          }
          if (cancelled) return;
          setConditionOptions({
            company: companiesJson.companies.map((company) => ({
              value: company.id,
              label: company.name,
            })),
            label: labelsJson.labels.map((label) => ({
              value: label.id,
              label: label.externalId ? `${label.name} (${label.externalId})` : label.name,
            })),
          });
        } catch (error) {
          console.error(error);
          if (!cancelled) {
            toast.error(t`Failed to load rule builder options`);
            setConditionOptions({});
          }
        }
      })();

      await Promise.all([eventTypesRequest, optionsRequest]);
      if (!cancelled) setLoaded(true);
    }

    load(activeTeam.id);
    return () => {
      cancelled = true;
    };
  }, [activeTeam?.id]);

  const eventTypes = useMemo(() => localizeEventTypes(rawEventTypes, t), [rawEventTypes, t]);
  const wildcardAvailable = eventTypes.some((eventType) => Boolean(eventType.webhook));

  return { eventTypes, conditionOptions, wildcardAvailable, loaded };
}

/**
 * The event types alone, for pages that only name events, such as the delivery
 * log. Quietly empty for a caller that may not read rules.
 */
export function useEventTypes() {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  const [rawEventTypes, setRawEventTypes] = useState<EventTypeDto[]>([]);

  useEffect(() => {
    if (!activeTeam?.id) return;
    let cancelled = false;
    requestJson(`/${activeTeam.id}/event-types`)
      .then((json) => {
        if (!cancelled && json.success) setRawEventTypes(json.eventTypes as EventTypeDto[]);
      })
      .catch((error) => console.error(error));
    return () => {
      cancelled = true;
    };
  }, [activeTeam?.id]);

  return useMemo(() => localizeEventTypes(rawEventTypes, t), [rawEventTypes, t]);
}

/** The event's name as integrators know it: the webhook event name, or its type. */
export function getEventName(eventType: string, eventTypes: EventTypeDto[]) {
  const definition = eventTypes.find((entry) => entry.type === eventType);
  return definition?.webhook?.eventType ?? eventType;
}

export function getEventLabel(eventType: string, eventTypes: EventTypeDto[], t: TranslationFunction) {
  if (eventType === wildcardEventType) return t`All supported webhook events`;
  const definition = eventTypes.find((entry) => entry.type === eventType);
  return definition?.ui?.label ?? eventType;
}

function describeValue(
  value: unknown,
  options: { value: string; label: string }[] | undefined
): string {
  if (Array.isArray(value)) {
    return value.map((entry) => describeValue(entry, options)).join(", ");
  }
  if (typeof value === "string") {
    return options?.find((option) => option.value === value)?.label ?? value;
  }
  return String(value);
}

/** A rule's condition in one line, such as "Document type in Invoice, Credit note". */
export function describeCondition(
  rule: Pick<RuleDto, "eventType" | "condition">,
  eventTypes: EventTypeDto[],
  conditionOptions: ConditionPickerOptions,
  t: TranslationFunction
) {
  const definition = eventTypes.find((entry) => entry.type === rule.eventType);
  // In the order the rule editor shows them: the order the event type lists its fields.
  const rows = sortConditionRows(
    flattenCondition(rule.condition),
    (definition?.conditionFields ?? []).map((field) => field.path)
  );
  if (rows.length === 0) return t`All events`;

  return rows
    .map((row) => {
      const field = definition?.conditionFields.find((entry) => entry.path === row.path);
      const label = field?.label ?? row.path;
      const options = field?.picker ? conditionOptions[field.picker] : field?.enumOptions;
      const value = describeValue(row.value, options);
      switch (row.operator) {
        case "eq":
          return `${label} = ${value}`;
        case "neq":
          return `${label} ≠ ${value}`;
        case "in":
          return t`${label} in ${value}`;
        case "notIn":
          return t`${label} not in ${value}`;
        case "contains":
          return t`${label} contains ${value}`;
        case "exists":
          return row.value === false ? t`${label} is empty` : t`${label} is set`;
      }
    })
    // The CSV trims each line, so the spaces stay out of the translated word.
    .join(` ${t`and`} `);
}

/** Where an action goes: the webhook's host and path, or the email addresses. */
export function describeActionTarget(action: VersionedAction) {
  if (action.type === "email") return action.config.to.join(", ");
  try {
    const url = new URL(action.config.url);
    return `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return action.config.url;
  }
}

export type DeliveryDisplay = {
  label: string;
  shape: "filled" | "half" | "outline" | "unknown";
  tone: "normal" | "positive" | "attention";
  /** The label is machine data, such as an HTTP status code. */
  mono: boolean;
};

/** How a delivery shows: the HTTP status of a webhook, or what became of an email. */
export function getDeliveryDisplay(
  delivery: Pick<RuleDeliverySummaryDto, "status" | "lastResponseStatus" | "actionType">,
  t: TranslationFunction
): DeliveryDisplay {
  const code = delivery.lastResponseStatus;
  switch (delivery.status) {
    case "succeeded":
      return code !== null
        ? { label: String(code), shape: "filled", tone: "normal", mono: true }
        : { label: delivery.actionType === "email" ? t`Sent` : t`Succeeded`, shape: "filled", tone: "normal", mono: false };
    case "failed":
      return { label: t`Retrying`, shape: "half", tone: "attention", mono: false };
    case "giving_up":
      return code !== null
        ? { label: String(code), shape: "filled", tone: "attention", mono: true }
        : { label: t`Failed`, shape: "filled", tone: "attention", mono: false };
    case "pending":
    case "in_flight":
      return { label: t`Pending`, shape: "half", tone: "normal", mono: false };
  }
}

/** A delivery is failing when its last attempt failed, whether or not it is retried. */
export function isFailingDelivery(delivery: Pick<RuleDeliverySummaryDto, "status"> | undefined) {
  return delivery?.status === "failed" || delivery?.status === "giving_up";
}

/** A response time as people read it: "214 ms", or "2.4 s" from a second on. */
export function formatDuration(durationMs: number | null | undefined) {
  if (durationMs === null || durationMs === undefined) return null;
  if (durationMs < 1000) return `${durationMs} ms`;
  return `${(durationMs / 1000).toFixed(durationMs < 10_000 ? 1 : 0)} s`;
}

/** Whether a delivery can be sent again: once it has an outcome. */
export function canRedeliver(delivery: Pick<RuleDeliverySummaryDto, "status">) {
  return delivery.status === "succeeded" || delivery.status === "failed" || delivery.status === "giving_up";
}
