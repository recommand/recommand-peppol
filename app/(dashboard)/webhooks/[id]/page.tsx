import { RequirePermission } from "@core/components/no-access";
import { AsyncButton } from "@core/components/async-button";
import { CodeBlock } from "@core/components/code-block";
import { ConfirmDialog } from "@core/components/confirm-dialog";
import { DetailSection } from "@core/components/detail-list";
import { DateTime } from "@core/components/date-time";
import { FormLabel } from "@core/components/form-section";
import { PageTemplate } from "@core/components/page-template";
import {
  emptyEmailAction,
  emptyWebhookAction,
  wildcardEventType,
} from "@core/components/rules/rule-constants";
import { buildCondition, flattenCondition, isIncompleteConditionRow, sortConditionRows } from "@core/components/rules/rule-helpers";
import { requestJson } from "@core/components/rules/rules-api";
import type {
  EventTypeDto,
  RuleConditionRow,
  RuleDeliveriesPageDto,
  RuleDeliveryDto,
  RuleDto,
  RuleEditorDraft,
} from "@core/components/rules/types";
import { Badge } from "@core/components/ui/badge";
import { Button } from "@core/components/ui/button";
import { Input } from "@core/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@core/components/ui/select";
import { toast } from "@core/components/ui/sonner";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { Switch } from "@core/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@core/components/ui/tabs";
import { useActiveTeam, usePermissionChecker } from "@core/hooks/user";
import { useDateFormat } from "@core/hooks/use-date-format";
import { useTranslation } from "@core/hooks/use-translation";
import { useUnsavedChanges } from "@core/hooks/use-unsaved-changes";
import { cn } from "@core/lib/utils";
import { canRedeliver, RuleDeliveries } from "@peppol/components/rules/rule-deliveries";
import {
  ActionsStep,
  ConditionsStep,
  StepCard,
  describeRuleSaveFailure,
  firstRuleDraftError,
  validateRuleDraft,
} from "@peppol/components/rules/rule-editor";
import {
  describeActionTarget,
  getDeliveryDisplay,
  getEventName,
  useRuleContext,
} from "@peppol/components/rules/rules-data";
import { formatSampleWebhookBody, getSampleWebhookBody } from "@peppol/lib/client/webhook-samples";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { type Location, useNavigate, useParams, useSearchParams } from "react-router-dom";

const RECENT_DELIVERIES = 10;
const TABS = ["rule", "deliveries"] as const;
type Tab = (typeof TABS)[number];

const EMPTY_DRAFT: RuleEditorDraft = {
  name: "",
  enabled: true,
  eventType: "",
  conditionRows: [],
  actions: [structuredClone(emptyWebhookAction)],
};

/** What a draft saves as, to tell whether it changed; row IDs only exist in the editor. */
function draftSnapshot(draft: RuleEditorDraft) {
  return JSON.stringify({
    name: draft.name,
    enabled: draft.enabled,
    eventType: draft.eventType,
    conditionRows: draft.conditionRows.map(({ id: _id, ...row }: RuleConditionRow) => row),
    actions: draft.actions,
  });
}

// Switching between the rule and its deliveries keeps the draft; only leaving the page loses it.
const leavesPage = (current: Location, next: Location) => current.pathname !== next.pathname;

/**
 * The draft with its conditions in the order the event type lists its fields.
 * A saved condition does not keep the order its rows were written in, so the
 * editor shows them in the same order as the list of rules.
 */
function withSortedConditions(draft: RuleEditorDraft, eventTypes: EventTypeDto[]): RuleEditorDraft {
  const fields = eventTypes.find((entry) => entry.type === draft.eventType)?.conditionFields ?? [];
  return {
    ...draft,
    conditionRows: sortConditionRows(
      draft.conditionRows,
      fields.map((field) => field.path)
    ),
  };
}

function draftFromRule(rule: RuleDto, eventTypes: EventTypeDto[]): RuleEditorDraft {
  return withSortedConditions(
    {
      id: rule.id,
      name: rule.name,
      enabled: rule.enabled,
      eventType: rule.eventType,
      conditionRows: flattenCondition(rule.condition),
      actions: structuredClone(rule.actions),
    },
    eventTypes
  );
}

export default function Page() {
  const { id } = useParams<{ id: string }>();

  return (
    <RequirePermission permission={!id || id === "new" ? "core.rules.write" : "core.rules.read"}>
      <RulePage />
    </RequirePermission>
  );
}

function RulePage() {
  const { id } = useParams<{ id: string }>();
  const isNew = !id || id === "new";
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { format } = useDateFormat();
  const activeTeam = useActiveTeam();
  const hasPermission = usePermissionChecker();
  const canEdit = hasPermission("core.rules.write");
  const canDelete = hasPermission("core.rules.delete");
  const nameId = useId();
  const { eventTypes, conditionOptions, wildcardAvailable, loaded } = useRuleContext();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab") as Tab | null;
  const tab: Tab = !isNew && tabParam && TABS.includes(tabParam) ? tabParam : "rule";

  const [rule, setRule] = useState<RuleDto | null>(null);
  // The rule as fetched, until the event types are known to order its conditions.
  const [fetchedRule, setFetchedRule] = useState<RuleDto | null>(null);
  const [isLoading, setIsLoading] = useState(!isNew);
  const [isSaving, setIsSaving] = useState(false);
  const [draft, setDraft] = useState<RuleEditorDraft>(EMPTY_DRAFT);
  // The draft as last loaded or saved, to tell unsaved changes apart.
  const [savedDraft, setSavedDraft] = useState<RuleEditorDraft>(EMPTY_DRAFT);
  const [showIncompleteConditions, setShowIncompleteConditions] = useState(false);
  const isDirty = useMemo(() => draftSnapshot(draft) !== draftSnapshot(savedDraft), [draft, savedDraft]);
  // Missing or invalid fields show once saving was tried, and clear as they are fixed.
  const [showErrors, setShowErrors] = useState(false);
  const draftErrors = useMemo(() => validateRuleDraft(draft, t), [draft, t]);
  const shownErrors = showErrors ? draftErrors : undefined;
  const formRef = useRef<HTMLFieldSetElement>(null);
  const { runUnguarded, prompt } = useUnsavedChanges(isDirty, { shouldBlock: leavesPage });

  const [recent, setRecent] = useState<RuleDeliveryDto[]>([]);
  const [recentTotal, setRecentTotal] = useState(0);

  const eventType = eventTypes.find((entry) => entry.type === draft.eventType);

  // A new rule starts on the first event type once they are known.
  useEffect(() => {
    if (isNew && !draft.eventType && eventTypes.length > 0) {
      const start = (current: RuleEditorDraft) => ({ ...current, eventType: eventTypes[0].type });
      setDraft(start);
      setSavedDraft(start);
    }
  }, [isNew, draft.eventType, eventTypes]);

  const setTab = (next: Tab) => {
    setSearchParams(
      (previous) => {
        const params = new URLSearchParams(previous);
        if (next === "rule") params.delete("tab");
        else params.set("tab", next);
        params.delete("page");
        return params;
      },
      { replace: true }
    );
  };

  const fetchRule = useCallback(async () => {
    if (isNew || !activeTeam?.id) return;
    try {
      const json = await requestJson(`/${activeTeam.id}/rules/${id}`);
      if (!json.success) throw new Error(stringifyActionFailure(json.errors));
      setFetchedRule(json.rule as RuleDto);
    } catch (error) {
      console.error(error);
      setRule(null);
      setIsLoading(false);
    }
  }, [isNew, id, activeTeam?.id]);

  useEffect(() => {
    if (!fetchedRule || !loaded) return;
    const loadedDraft = draftFromRule(fetchedRule, eventTypes);
    setRule(fetchedRule);
    setDraft(loadedDraft);
    setSavedDraft(loadedDraft);
    setFetchedRule(null);
    setIsLoading(false);
  }, [fetchedRule, loaded, eventTypes]);

  const fetchDeliveries = useCallback(
    async (page: number, limit: number) => {
      if (isNew || !activeTeam?.id) return null;
      const json = await requestJson(`/${activeTeam.id}/rules/${id}/deliveries?page=${page}&limit=${limit}`);
      if (!json.success) throw new Error(stringifyActionFailure(json.errors));
      return json as { success: true } & RuleDeliveriesPageDto;
    },
    [isNew, id, activeTeam?.id]
  );

  const fetchRecent = useCallback(async () => {
    try {
      const result = await fetchDeliveries(1, RECENT_DELIVERIES);
      if (!result) return;
      setRecent(result.deliveries);
      setRecentTotal(result.pagination.total);
    } catch (error) {
      console.error(error);
      toast.error(t`Failed to load deliveries`);
    }
  }, [fetchDeliveries, t]);

  useEffect(() => {
    fetchRule();
    fetchRecent();
  }, [fetchRule, fetchRecent]);

  const fetchDeliveriesPage = useCallback(
    async (page: number, limit: number) => {
      try {
        return await fetchDeliveries(page, limit);
      } catch (error) {
        console.error(error);
        toast.error(t`Failed to load deliveries`);
        return null;
      }
    },
    [fetchDeliveries, t]
  );

  const retryDelivery = useCallback(
    async (deliveryId: string) => {
      if (!activeTeam?.id || isNew) return;
      try {
        const json = await requestJson(`/${activeTeam.id}/rules/${id}/deliveries/${deliveryId}/retry`, {
          method: "POST",
        });
        if (!json.success) throw new Error(stringifyActionFailure(json.errors));
        toast.success(t`Delivery queued`);
        await fetchRecent();
      } catch (error) {
        console.error(error);
        toast.error(t`Failed to requeue delivery`);
      }
    },
    [activeTeam?.id, isNew, id, t, fetchRecent]
  );

  function changeEventType(nextEventType: string) {
    if (nextEventType === wildcardEventType) {
      setDraft((current) => ({
        ...current,
        eventType: nextEventType,
        conditionRows: [],
        actions: [structuredClone(emptyWebhookAction)],
      }));
      return;
    }

    const next = eventTypes.find((entry) => entry.type === nextEventType);
    setDraft((current) => ({
      ...current,
      eventType: nextEventType,
      conditionRows: current.eventType === nextEventType ? current.conditionRows : [],
      actions:
        current.eventType === wildcardEventType
          ? [structuredClone(next?.email ? emptyEmailAction : emptyWebhookAction)]
          : current.actions.filter((action) => action.type !== "email" || Boolean(next?.email)),
    }));
  }

  async function save() {
    if (!activeTeam?.id) {
      toast.error(t`No active team selected`);
      return;
    }

    if (draft.eventType !== wildcardEventType && draft.conditionRows.some(isIncompleteConditionRow)) {
      setShowIncompleteConditions(true);
      toast.error(t`Fill in or remove the empty condition before saving.`);
      return;
    }
    setShowIncompleteConditions(false);

    const problem = firstRuleDraftError(draftErrors);
    if (problem) {
      setShowErrors(true);
      toast.error(problem);
      // Once the fields are marked, the first one to fix takes the focus.
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }

    const payload = {
      name: draft.name,
      enabled: draft.enabled,
      eventType: draft.eventType,
      condition: draft.eventType === wildcardEventType ? null : buildCondition(draft.conditionRows),
      actions: draft.actions,
    };

    const sent = draft;
    setIsSaving(true);
    try {
      const json = isNew
        ? await requestJson(`/${activeTeam.id}/rules`, { method: "POST", body: JSON.stringify(payload) })
        : await requestJson(`/${activeTeam.id}/rules/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
      if (!json.success) {
        toast.error(describeRuleSaveFailure(json.errors, sent, t));
        return;
      }

      toast.success(isNew ? t`Rule created successfully` : t`Rule updated successfully`);
      setRule(json.rule as RuleDto);
      // The saved rule shows its conditions in the order the list shows them.
      const savedAs = withSortedConditions(sent, eventTypes);
      setSavedDraft(savedAs);
      setDraft((current) => (current === sent ? savedAs : current));
      setShowErrors(false);
      if (isNew) {
        runUnguarded(() => navigate(`/webhooks/${(json.rule as RuleDto).id}`, { replace: true }));
      }
    } catch (error) {
      console.error(error);
      toast.error(t`Failed to save rule`);
    } finally {
      setIsSaving(false);
    }
  }

  // Throws when the rule is not deleted, so the confirmation shows why.
  async function deleteRule() {
    if (!activeTeam?.id || isNew) return;
    const json = await requestJson(`/${activeTeam.id}/rules/${id}`, { method: "DELETE" }).catch((error) => {
      console.error(error);
      throw new Error(t`Failed to delete rule`);
    });
    if (!json.success) throw new Error(stringifyActionFailure(json.errors));
    toast.success(t`Rule deleted successfully`);
    runUnguarded(() => navigate("/webhooks"));
  }

  const groupedEventTypes = useMemo(() => {
    const groups = new Map<string, typeof eventTypes>();
    for (const entry of eventTypes) {
      const group = entry.ui?.group ?? "";
      groups.set(group, [...(groups.get(group) ?? []), entry]);
    }
    return [...groups.entries()];
  }, [eventTypes]);

  const sampleRequest = useMemo(() => {
    const webhookEventType =
      draft.eventType === wildcardEventType
        ? (eventTypes.find((entry) => entry.webhook)?.webhook?.eventType ?? "document.received")
        : eventType?.webhook?.eventType;
    if (!webhookEventType) return null;
    const body = getSampleWebhookBody(webhookEventType);
    if (!body) return null;
    const webhook = draft.actions.find((action) => action.type === "webhook");
    const lines = [
      `POST ${webhook?.type === "webhook" && webhook.config.url ? webhook.config.url : "https://example.com/webhook"}`,
      "Content-Type: application/json",
      "X-Idempotency-Key: <delivery ID>",
      ...(webhook?.type === "webhook" && webhook.config.secret ? ["X-Signature: sha256=<hex>"] : []),
      "",
      formatSampleWebhookBody(body),
    ];
    return lines.join("\n");
  }, [draft.eventType, draft.actions, eventType, eventTypes]);

  const crumbs = [{ label: t`Automation` }, { label: t`Rules and webhooks`, href: "/webhooks" }];

  if (!isNew && (isLoading || !rule)) {
    return (
      <PageTemplate breadcrumbs={[...crumbs, { label: isLoading ? t`Loading...` : t`Not found` }]}>
        {isLoading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t`This rule does not exist or was deleted.`}</p>
        )}
      </PageTemplate>
    );
  }

  const title = draft.name.trim() || (isNew ? t`New rule` : (rule?.name ?? ""));
  const description = rule
    ? [
        rule.id,
        rule.enabled ? t`enabled` : t`disabled`,
        t`last edited ${format(rule.updatedAt ?? rule.createdAt, "date")}`,
      ].join(" · ")
    : t`Choose when this rule should run and what it should do.`;

  return (
    <PageTemplate
      breadcrumbs={[...crumbs, { label: isNew ? t`New rule` : (rule?.name ?? "") }]}
      title={title}
      description={description}
      controls={
        <>
          {canDelete && !isNew && rule && (
            <ConfirmDialog
              title={t`Delete rule`}
              description={t`"${rule.name}" stops running and its delivery history is deleted. This cannot be undone.`}
              confirmButtonText={t`Delete rule`}
              onConfirm={deleteRule}
              trigger={<Button variant="destructive">{t`Delete`}</Button>}
            />
          )}
          {canEdit && tab === "rule" && (
            <Button onClick={save} disabled={isSaving || !loaded}>
              {isSaving && <Loader2 className="animate-spin" />}
              {t`Save rule`}
            </Button>
          )}
        </>
      }
      mainClassName="pt-6"
    >
      {!isNew && rule && (
        <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
          <TabsList variant="line" className="-mx-gutter w-auto justify-start overflow-x-auto px-gutter">
            <TabsTrigger value="rule" className="font-normal">
              {t`Rule`}
            </TabsTrigger>
            <TabsTrigger value="deliveries" className="font-normal">
              {t`Deliveries`}
              {recentTotal > 0 && <span className="text-xs text-muted-foreground tabular-nums">{recentTotal}</span>}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      )}
      {tab === "deliveries" && rule ? (
        <RuleDeliveries rule={rule} eventTypes={eventTypes} fetchPage={fetchDeliveriesPage} onRetry={canEdit ? retryDelivery : undefined} />
      ) : (
        <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
          <fieldset ref={formRef} className="flex min-w-0 flex-col gap-4" disabled={!canEdit}>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <FormLabel htmlFor={nameId}>{t`Name`}</FormLabel>
                <Input
                  id={nameId}
                  required
                  aria-invalid={Boolean(shownErrors?.name) || undefined}
                  aria-describedby={shownErrors?.name ? `${nameId}-error` : undefined}
                  value={draft.name}
                  onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
                />
              </div>
              <label className="flex h-control items-center gap-2 text-sm">
                <Switch
                  checked={draft.enabled}
                  disabled={!canEdit}
                  onCheckedChange={(checked) => setDraft((current) => ({ ...current, enabled: checked }))}
                />
                {t`Enabled`}
              </label>
            </div>
            {shownErrors?.name && (
              <p id={`${nameId}-error`} role="alert" className="-mt-2 text-xs text-destructive">
                {shownErrors.name}
              </p>
            )}

            <StepCard step={1} title={t`When`}>
              <div className="flex flex-col gap-3 sm:flex-row">
                <div className="flex flex-col gap-1.5 sm:w-72 sm:shrink-0">
                  <FormLabel htmlFor={`${nameId}-event`}>{t`Event`}</FormLabel>
                  <Select value={draft.eventType} onValueChange={(value) => changeEventType(String(value))}>
                    <SelectTrigger id={`${nameId}-event`} className="w-full">
                      <SelectValue placeholder={t`Select event type`} />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      {wildcardAvailable && (
                        <SelectItem value={wildcardEventType}>{t`All supported webhook events`}</SelectItem>
                      )}
                      {groupedEventTypes.map(([group, entries]) => (
                        <SelectGroup key={group}>
                          {group && <SelectLabel>{group}</SelectLabel>}
                          {entries.map((entry) => (
                            <SelectItem key={entry.type} value={entry.type}>
                              {entry.ui?.label ?? entry.type}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex min-w-0 flex-col gap-1.5 sm:pt-5">
                  {draft.eventType === wildcardEventType ? (
                    <p className="text-sm text-foreground/80">
                      {t`Every event that can be sent as a webhook, each with its own body.`}
                    </p>
                  ) : (
                    <>
                      {eventType?.ui?.description && (
                        <p className="text-sm text-foreground/80">{eventType.ui.description}</p>
                      )}
                      {draft.eventType && (
                        <span className="font-mono text-xs text-muted-foreground">{draft.eventType}</span>
                      )}
                    </>
                  )}
                </div>
              </div>
            </StepCard>

            <ConditionsStep
              draft={draft}
              eventType={eventType}
              conditionOptions={conditionOptions}
              setDraft={setDraft}
              showIncomplete={showIncompleteConditions}
              isReadOnly={!canEdit}
            />

            <ActionsStep
              draft={draft}
              eventType={eventType}
              setDraft={setDraft}
              errors={shownErrors}
              isReadOnly={!canEdit}
            />
          </fieldset>

          <aside className="flex min-w-0 flex-col gap-6 xl:sticky xl:top-[calc(var(--spacing-topbar)+1.5rem)] xl:self-start">
            {!isNew && (
              <DetailSection
                title={t`Recent deliveries`}
                action={
                  recentTotal > 0 && (
                    <Button variant="link" className="text-xs" onClick={() => setTab("deliveries")}>
                      {recentTotal === 1 ? t`View delivery` : t`All ${recentTotal} deliveries`}
                    </Button>
                  )
                }
              >
                {recent.length === 0 ? (
                  <p className="rounded-lg border px-4 py-3 text-sm text-muted-foreground">
                    {t`No deliveries yet. They show up here once an event matches this rule.`}
                  </p>
                ) : (
                  <ul className="flex flex-col rounded-lg border">
                    {recent.map((delivery) => {
                      const display = getDeliveryDisplay(delivery, t);
                      const action = rule?.actions[delivery.actionIndex];
                      return (
                        <li
                          key={delivery.id}
                          className="flex items-center justify-between gap-3 border-b px-4 py-2.5 last:border-b-0"
                        >
                          <div className="flex min-w-0 flex-col gap-1">
                            <div className="flex min-w-0 items-center gap-2">
                              <Badge variant="tag">{delivery.actionType === "webhook" ? t`Webhook` : t`Email`}</Badge>
                              <span
                                className="truncate font-mono text-xs"
                                title={action ? describeActionTarget(action) : undefined}
                              >
                                {action ? describeActionTarget(action) : t`Action #${delivery.actionIndex + 1}`}
                              </span>
                            </div>
                            <span className="text-xs text-muted-foreground">
                              {getEventName(delivery.eventType, eventTypes)} ·{" "}
                              <DateTime value={delivery.processedAt ?? delivery.updatedAt} format="eventTime" />
                              {delivery.attempts > 1 && ` · ${t`${delivery.attempts} attempts`}`}
                            </span>
                            {delivery.lastError && delivery.status !== "succeeded" && (
                              <span className="text-xs text-warning-foreground">{delivery.lastError}</span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <StatusLabel shape={display.shape} tone={display.tone} className={cn("text-sm font-normal whitespace-nowrap", display.mono && "font-mono")}>
                              {display.label}
                            </StatusLabel>
                            {canEdit && canRedeliver(delivery) && (
                              <AsyncButton variant="ghost" size="sm" onClick={() => retryDelivery(delivery.id)}>
                                {delivery.status === "succeeded" ? t`Redeliver` : t`Retry`}
                              </AsyncButton>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </DetailSection>
            )}

            {sampleRequest && (
              <DetailSection title={t`Sample payload`}>
                <CodeBlock code={sampleRequest} copyable />
                <p className="text-xs text-muted-foreground">
                  {t`What a webhook of this rule receives. The identifiers are examples.`}
                </p>
              </DetailSection>
            )}
          </aside>
        </div>
      )}
      {prompt}
    </PageTemplate>
  );
}
