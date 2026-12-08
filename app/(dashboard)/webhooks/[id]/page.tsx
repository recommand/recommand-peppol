import { AsyncButton } from "@core/components/async-button";
import { CodeBlock } from "@core/components/code-block";
import { ConfirmDialog } from "@core/components/confirm-dialog";
import { DetailSection } from "@core/components/detail-list";
import { PageTemplate } from "@core/components/page-template";
import { RuleDeliveriesDialog } from "@core/components/rules/rule-deliveries-dialog";
import {
  emptyEmailAction,
  emptyWebhookAction,
  wildcardEventType,
} from "@core/components/rules/rule-constants";
import { buildCondition, flattenCondition } from "@core/components/rules/rule-helpers";
import { requestJson } from "@core/components/rules/rules-api";
import type {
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
import { useActiveTeam } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";
import {
  ActionsStep,
  ConditionsStep,
  FieldLabel,
  StepCard,
} from "@peppol/components/rules/rule-editor";
import {
  describeActionTarget,
  formatDeliveryTime,
  getDeliveryDisplay,
  getEventName,
  useRuleContext,
} from "@peppol/components/rules/rules-data";
import { formatSampleWebhookBody, getSampleWebhookBody } from "@peppol/lib/client/webhook-samples";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

const RECENT_DELIVERIES = 10;

function draftFromRule(rule: RuleDto): RuleEditorDraft {
  return {
    id: rule.id,
    name: rule.name,
    enabled: rule.enabled,
    eventType: rule.eventType,
    conditionRows: flattenCondition(rule.condition),
    actions: structuredClone(rule.actions),
  };
}

export default function Page() {
  const { id } = useParams<{ id: string }>();
  const isNew = !id || id === "new";
  const navigate = useNavigate();
  const { t, language } = useTranslation();
  const activeTeam = useActiveTeam();
  const nameId = useId();
  const { eventTypes, conditionOptions, wildcardAvailable, loaded } = useRuleContext();

  const [rule, setRule] = useState<RuleDto | null>(null);
  const [isLoading, setIsLoading] = useState(!isNew);
  const [isSaving, setIsSaving] = useState(false);
  const [draft, setDraft] = useState<RuleEditorDraft>({
    name: "",
    enabled: true,
    eventType: "",
    conditionRows: [],
    actions: [structuredClone(emptyWebhookAction)],
  });

  const [recent, setRecent] = useState<RuleDeliveryDto[]>([]);
  const [recentTotal, setRecentTotal] = useState(0);
  const [deliveriesOpen, setDeliveriesOpen] = useState(false);
  const [deliveries, setDeliveries] = useState<RuleDeliveryDto[]>([]);
  const [deliveriesPage, setDeliveriesPage] = useState(1);
  const [deliveriesPageCount, setDeliveriesPageCount] = useState(1);
  const [deliveriesTotal, setDeliveriesTotal] = useState(0);

  const eventType = eventTypes.find((entry) => entry.type === draft.eventType);

  // A new rule starts on the first event type once they are known.
  useEffect(() => {
    if (isNew && !draft.eventType && eventTypes.length > 0) {
      setDraft((current) => ({ ...current, eventType: eventTypes[0].type }));
    }
  }, [isNew, draft.eventType, eventTypes]);

  const fetchRule = useCallback(async () => {
    if (isNew || !activeTeam?.id) return;
    try {
      const json = await requestJson(`/${activeTeam.id}/rules/${id}`);
      if (!json.success) throw new Error(stringifyActionFailure(json.errors));
      setRule(json.rule as RuleDto);
      setDraft(draftFromRule(json.rule as RuleDto));
    } catch (error) {
      console.error(error);
      setRule(null);
    } finally {
      setIsLoading(false);
    }
  }, [isNew, id, activeTeam?.id]);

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

  async function openDeliveryLog(page = 1) {
    try {
      const result = await fetchDeliveries(page, 25);
      if (!result) return;
      setDeliveries(result.deliveries);
      setDeliveriesPage(result.pagination.page);
      setDeliveriesPageCount(Math.max(1, result.pagination.totalPages));
      setDeliveriesTotal(result.pagination.total);
      setDeliveriesOpen(true);
    } catch (error) {
      console.error(error);
      toast.error(t`Failed to load deliveries`);
    }
  }

  async function retryDelivery(deliveryId: string) {
    if (!activeTeam?.id || isNew) return;
    try {
      const json = await requestJson(`/${activeTeam.id}/rules/${id}/deliveries/${deliveryId}/retry`, {
        method: "POST",
      });
      if (!json.success) throw new Error(stringifyActionFailure(json.errors));
      toast.success(t`Delivery queued`);
      await fetchRecent();
      if (deliveriesOpen) await openDeliveryLog(deliveriesPage);
    } catch (error) {
      console.error(error);
      toast.error(t`Failed to requeue delivery`);
    }
  }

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

    const payload = {
      name: draft.name,
      enabled: draft.enabled,
      eventType: draft.eventType,
      condition: draft.eventType === wildcardEventType ? null : buildCondition(draft.conditionRows),
      actions: draft.actions,
    };

    setIsSaving(true);
    try {
      const json = isNew
        ? await requestJson(`/${activeTeam.id}/rules`, { method: "POST", body: JSON.stringify(payload) })
        : await requestJson(`/${activeTeam.id}/rules/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
      if (!json.success) throw new Error(stringifyActionFailure(json.errors));

      toast.success(isNew ? t`Rule created successfully` : t`Rule updated successfully`);
      setRule(json.rule as RuleDto);
      if (isNew) {
        navigate(`/webhooks/${(json.rule as RuleDto).id}`, { replace: true });
      }
    } catch (error) {
      console.error(error);
      toast.error(error instanceof Error ? t(error.message) : t`Failed to save rule`);
    } finally {
      setIsSaving(false);
    }
  }

  async function deleteRule() {
    if (!activeTeam?.id || isNew) return;
    try {
      const json = await requestJson(`/${activeTeam.id}/rules/${id}`, { method: "DELETE" });
      if (!json.success) throw new Error(stringifyActionFailure(json.errors));
      toast.success(t`Rule deleted successfully`);
      navigate("/webhooks");
    } catch (error) {
      console.error(error);
      toast.error(t`Failed to delete rule`);
    }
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
    const body = getSampleWebhookBody(webhookEventType, activeTeam?.id);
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
  }, [draft.eventType, draft.actions, eventType, eventTypes, activeTeam?.id]);

  const listCrumb = { label: t`Rules and webhooks`, href: "/webhooks" };

  if (!isNew && (isLoading || !rule)) {
    return (
      <PageTemplate breadcrumbs={[listCrumb, { label: isLoading ? t`Loading...` : t`Not found` }]}>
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
        t`last edited ${new Date(rule.updatedAt ?? rule.createdAt).toLocaleDateString(language, { day: "numeric", month: "short", year: "numeric" })}`,
      ].join(" · ")
    : t`Choose when this rule should run and what it should do.`;

  return (
    <PageTemplate
      breadcrumbs={[listCrumb, { label: isNew ? t`New rule` : (rule?.name ?? "") }]}
      title={title}
      description={description}
      buttons={[
        ...(!isNew
          ? [
              <ConfirmDialog
                key="delete"
                title={t`Delete rule`}
                description={t`Are you sure you want to delete this rule? This action cannot be undone.`}
                confirmButtonText={t`Delete`}
                onConfirm={deleteRule}
                trigger={<Button variant="outline">{t`Delete`}</Button>}
              />,
            ]
          : []),
        <Button key="save" onClick={save} disabled={isSaving || !loaded}>
          {isSaving && <Loader2 className="animate-spin" />}
          {t`Save rule`}
        </Button>,
      ]}
      mainClassName="pt-6"
    >
      <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <FieldLabel htmlFor={nameId}>{t`Name`}</FieldLabel>
              <Input
                id={nameId}
                value={draft.name}
                onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
                placeholder={t`Rule name`}
              />
            </div>
            <label className="flex h-control items-center gap-2 text-sm">
              <Switch
                checked={draft.enabled}
                onCheckedChange={(checked) => setDraft((current) => ({ ...current, enabled: checked }))}
              />
              {t`Enabled`}
            </label>
          </div>

          <StepCard step={1} title={t`When`}>
            <div className="flex flex-col gap-3 sm:flex-row">
              <div className="flex flex-col gap-1.5 sm:w-72 sm:shrink-0">
                <FieldLabel>{t`Event`}</FieldLabel>
                <Select value={draft.eventType} onValueChange={(value) => changeEventType(String(value))}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={t`Select event type`} />
                  </SelectTrigger>
                  <SelectContent>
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
          />

          <ActionsStep draft={draft} eventType={eventType} setDraft={setDraft} />
        </div>

        <aside className="flex min-w-0 flex-col gap-6 xl:sticky xl:top-[calc(var(--spacing-topbar)+1.5rem)] xl:self-start">
          {!isNew && (
            <DetailSection
              title={t`Recent deliveries`}
              action={
                recentTotal > 0 && (
                  <Button variant="link" className="text-xs" onClick={() => openDeliveryLog(1)}>
                    {t`All ${recentTotal} deliveries`}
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
                    const canRedeliver = ["succeeded", "failed", "giving_up"].includes(delivery.status);
                    return (
                      <li
                        key={delivery.id}
                        className="flex items-center justify-between gap-3 border-b px-4 py-2.5 last:border-b-0"
                      >
                        <div className="flex min-w-0 flex-col gap-1">
                          <div className="flex min-w-0 items-center gap-2">
                            <Badge variant="tag">{delivery.actionType === "webhook" ? t`Webhook` : t`Email`}</Badge>
                            <span
                              className={cn("truncate text-xs", delivery.actionType === "webhook" && "font-mono")}
                              title={action ? describeActionTarget(action) : undefined}
                            >
                              {action ? describeActionTarget(action) : t`Action #${delivery.actionIndex + 1}`}
                            </span>
                          </div>
                          <span className="text-xs text-muted-foreground">
                            {getEventName(delivery.eventType, eventTypes)} ·{" "}
                            {formatDeliveryTime(delivery.processedAt ?? delivery.updatedAt, language)}
                            {delivery.attempts > 1 && ` · ${t`${delivery.attempts} attempts`}`}
                          </span>
                          {delivery.lastError && delivery.status !== "succeeded" && (
                            <span className="text-xs text-warning-foreground">{delivery.lastError}</span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <StatusLabel shape={display.shape} tone={display.tone} className={cn(display.mono && "font-mono")}>
                            {display.label}
                          </StatusLabel>
                          {canRedeliver && (
                            <AsyncButton variant="outline" size="sm" onClick={() => retryDelivery(delivery.id)}>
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

      <RuleDeliveriesDialog
        open={deliveriesOpen}
        deliveriesRule={rule}
        deliveries={deliveries}
        deliveriesPage={deliveriesPage}
        deliveriesPageCount={deliveriesPageCount}
        deliveriesTotal={deliveriesTotal}
        onOpenChange={setDeliveriesOpen}
        onFetchDeliveries={async (_rule, page) => openDeliveryLog(page ?? 1)}
        onRetryDelivery={async (_ruleId, deliveryId) => retryDelivery(deliveryId)}
      />
    </PageTemplate>
  );
}
