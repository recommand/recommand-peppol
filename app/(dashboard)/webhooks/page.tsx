import { CodeBlock } from "@core/components/code-block";
import { DataTable } from "@core/components/data-table";
import { DataTableToolbar } from "@core/components/data-table/toolbar";
import { DetailSection } from "@core/components/detail-list";
import { FilterTabs } from "@core/components/filter-tabs";
import { PageTemplate } from "@core/components/page-template";
import { RuleDeliveriesDialog } from "@core/components/rules/rule-deliveries-dialog";
import { wildcardEventType } from "@core/components/rules/rule-constants";
import { requestJson } from "@core/components/rules/rules-api";
import type { RuleDeliveriesPageDto, RuleDeliveryDto, RuleDto } from "@core/components/rules/types";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@core/components/ui/alert-dialog";
import { Badge } from "@core/components/ui/badge";
import { Button } from "@core/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@core/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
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
  describeActionTarget,
  describeCondition,
  formatDeliveryTime,
  getDeliveryDisplay,
  getEventLabel,
  getEventName,
  isFailingDelivery,
  useRuleContext,
} from "@peppol/components/rules/rules-data";
import { formatSampleWebhookBody, getSampleWebhookBody } from "@peppol/lib/client/webhook-samples";
import { stringifyActionFailure } from "@recommand/lib/utils";
import {
  type ColumnDef,
  getCoreRowModel,
  getFilteredRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { Loader2, MoreHorizontal, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

const VIEWS = ["all", "webhook", "email", "failing"] as const;
type View = (typeof VIEWS)[number];
type StatusFilter = "all" | "enabled" | "disabled";

/** Clicks on the controls inside a row do not open the rule. */
function isInteractiveTarget(target: EventTarget | null) {
  return (
    target instanceof Element &&
    Boolean(target.closest("button, a, input, label, [role=switch], [role=menu], [role=menuitem], [role=dialog]"))
  );
}

export default function Page() {
  const { t, language } = useTranslation();
  const navigate = useNavigate();
  const activeTeam = useActiveTeam();
  const { eventTypes, conditionOptions, wildcardAvailable } = useRuleContext();

  const [rules, setRules] = useState<RuleDto[]>([]);
  const [lastDeliveries, setLastDeliveries] = useState<Record<string, RuleDeliveryDto | undefined>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [view, setView] = useState<View>("all");
  const [eventFilter, setEventFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [globalFilter, setGlobalFilter] = useState("");
  const [ruleToDelete, setRuleToDelete] = useState<RuleDto | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [deliveriesRule, setDeliveriesRule] = useState<RuleDto | null>(null);
  const [deliveries, setDeliveries] = useState<RuleDeliveryDto[]>([]);
  const [deliveriesPage, setDeliveriesPage] = useState(1);
  const [deliveriesPageCount, setDeliveriesPageCount] = useState(1);
  const [deliveriesTotal, setDeliveriesTotal] = useState(0);

  const fetchRules = useCallback(async () => {
    if (!activeTeam?.id) {
      setRules([]);
      setLastDeliveries({});
      setIsLoading(false);
      return;
    }

    try {
      const teamPath = `/${activeTeam.id}`;
      const json = await requestJson(`${teamPath}/rules`);
      if (!json.success) throw new Error(stringifyActionFailure(json.errors));
      const loaded = json.rules as RuleDto[];
      setRules(loaded);

      const entries = await Promise.all(
        loaded.map(async (rule) => {
          const deliveriesJson = await requestJson(`${teamPath}/rules/${rule.id}/deliveries?page=1&limit=1`);
          return [
            rule.id,
            deliveriesJson.success ? (deliveriesJson.deliveries as RuleDeliveryDto[])[0] : undefined,
          ] as const;
        })
      );
      setLastDeliveries(Object.fromEntries(entries));
    } catch (error) {
      console.error(error);
      toast.error(t`Failed to load rules and event metadata`);
    } finally {
      setIsLoading(false);
    }
  }, [activeTeam?.id, t]);

  useEffect(() => {
    fetchRules();
  }, [fetchRules]);

  async function setEnabled(rule: RuleDto, enabled: boolean) {
    if (!activeTeam?.id) return;
    setRules((current) => current.map((entry) => (entry.id === rule.id ? { ...entry, enabled } : entry)));
    try {
      const json = await requestJson(`/${activeTeam.id}/rules/${rule.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      });
      if (!json.success) throw new Error(stringifyActionFailure(json.errors));
      toast.success(enabled ? t`Rule enabled` : t`Rule disabled`);
    } catch (error) {
      console.error(error);
      setRules((current) =>
        current.map((entry) => (entry.id === rule.id ? { ...entry, enabled: rule.enabled } : entry))
      );
      toast.error(t`Failed to save rule`);
    }
  }

  async function deleteRule(rule: RuleDto) {
    if (!activeTeam?.id) {
      toast.error(t`No active team selected`);
      return;
    }
    setIsDeleting(true);
    try {
      const json = await requestJson(`/${activeTeam.id}/rules/${rule.id}`, { method: "DELETE" });
      if (!json.success) throw new Error(stringifyActionFailure(json.errors));
      toast.success(t`Rule deleted successfully`);
      setRuleToDelete(null);
      await fetchRules();
    } catch (error) {
      console.error(error);
      toast.error(t`Failed to delete rule`);
    } finally {
      setIsDeleting(false);
    }
  }

  async function fetchDeliveries(rule: RuleDto, page = 1) {
    if (!activeTeam?.id) return;
    try {
      const json = await requestJson(`/${activeTeam.id}/rules/${rule.id}/deliveries?page=${page}&limit=25`);
      if (!json.success) throw new Error(stringifyActionFailure(json.errors));
      const { deliveries, pagination } = json as { success: true } & RuleDeliveriesPageDto;
      setDeliveries(deliveries);
      setDeliveriesPage(pagination.page);
      // An empty list has no pages, but the dialog still shows it as page 1 of 1.
      setDeliveriesPageCount(Math.max(1, pagination.totalPages));
      setDeliveriesTotal(pagination.total);
    } catch (error) {
      console.error(error);
      toast.error(t`Failed to load deliveries`);
    }
  }

  async function openDeliveries(rule: RuleDto) {
    setDeliveriesRule(rule);
    setDeliveries([]);
    setDeliveriesPage(1);
    setDeliveriesPageCount(1);
    setDeliveriesTotal(0);
    await fetchDeliveries(rule, 1);
  }

  async function retryDelivery(ruleId: string, deliveryId: string) {
    if (!activeTeam?.id) return;
    try {
      const json = await requestJson(`/${activeTeam.id}/rules/${ruleId}/deliveries/${deliveryId}/retry`, {
        method: "POST",
      });
      if (!json.success) throw new Error(stringifyActionFailure(json.errors));
      toast.success(t`Delivery queued`);
      if (deliveriesRule) await fetchDeliveries(deliveriesRule, deliveriesPage);
      await fetchRules();
    } catch (error) {
      console.error(error);
      toast.error(t`Failed to requeue delivery`);
    }
  }

  const matchesView = useCallback(
    (rule: RuleDto, candidate: View) => {
      switch (candidate) {
        case "webhook":
        case "email":
          return rule.actions.some((action) => action.type === candidate);
        case "failing":
          return isFailingDelivery(lastDeliveries[rule.id]);
        default:
          return true;
      }
    },
    [lastDeliveries]
  );

  const counts = useMemo(
    () =>
      Object.fromEntries(
        VIEWS.map((candidate) => [candidate, rules.filter((rule) => matchesView(rule, candidate)).length])
      ) as Record<View, number>,
    [rules, matchesView]
  );

  const visibleRules = useMemo(
    () =>
      rules.filter(
        (rule) =>
          matchesView(rule, view) &&
          (eventFilter === "all" || rule.eventType === eventFilter) &&
          (statusFilter === "all" || (statusFilter === "enabled" ? rule.enabled : !rule.enabled))
      ),
    [rules, matchesView, view, eventFilter, statusFilter]
  );

  const columns = useMemo<ColumnDef<RuleDto>[]>(
    () => [
      {
        id: "enabled",
        header: t`On`,
        enableHiding: false,
        size: 56,
        cell: ({ row }) => (
          <Switch
            checked={row.original.enabled}
            onCheckedChange={(checked) => setEnabled(row.original, checked)}
            aria-label={row.original.enabled ? t`Disable rule` : t`Enable rule`}
          />
        ),
      },
      {
        id: "rule",
        accessorFn: (rule) => rule.name,
        header: t`Rule`,
        meta: { label: t`Rule` },
        cell: ({ row }) => (
          <div className={cn("flex min-w-0 flex-col gap-0.5", !row.original.enabled && "text-muted-foreground")}>
            <span className="truncate font-medium">{row.original.name}</span>
            <span className="truncate font-mono text-xs text-muted-foreground">{row.original.id}</span>
          </div>
        ),
      },
      {
        id: "event",
        accessorFn: (rule) => getEventName(rule.eventType, eventTypes),
        header: t`Event`,
        meta: { label: t`Event` },
        cell: ({ row }) =>
          row.original.eventType === wildcardEventType ? (
            <span className="text-sm">{t`All supported webhook events`}</span>
          ) : (
            <span
              className={cn("font-mono text-xs", !row.original.enabled && "text-muted-foreground")}
              title={getEventLabel(row.original.eventType, eventTypes, t)}
            >
              {getEventName(row.original.eventType, eventTypes)}
            </span>
          ),
      },
      {
        id: "condition",
        accessorFn: (rule) => describeCondition(rule, eventTypes, conditionOptions, t),
        header: t`Condition`,
        meta: { label: t`Condition` },
        cell: ({ getValue }) => (
          <span className="line-clamp-2 text-sm whitespace-normal text-foreground/80">{getValue() as string}</span>
        ),
      },
      {
        id: "actions",
        accessorFn: (rule) => rule.actions.map(describeActionTarget).join(" "),
        header: t`Actions`,
        meta: { label: t`Actions` },
        cell: ({ row }) => (
          <div className="flex min-w-0 flex-col gap-1">
            {row.original.actions.map((action, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: actions have no identity of their own.
              <div key={index} className="flex min-w-0 items-center gap-2">
                <Badge variant="tag">{action.type === "webhook" ? t`Webhook` : t`Email`}</Badge>
                <span
                  className={cn("truncate text-xs text-foreground/80", action.type === "webhook" && "font-mono")}
                  title={action.type === "webhook" ? action.config.url : action.config.to.join(", ")}
                >
                  {describeActionTarget(action)}
                </span>
              </div>
            ))}
          </div>
        ),
      },
      {
        id: "lastDelivery",
        accessorFn: (rule) => lastDeliveries[rule.id]?.status ?? "",
        header: () => <div className="text-right">{t`Last delivery`}</div>,
        meta: { label: t`Last delivery` },
        size: 130,
        cell: ({ row }) => {
          const delivery = lastDeliveries[row.original.id];
          if (!delivery) {
            return <div className="text-right text-xs text-muted-foreground">{t`No deliveries yet`}</div>;
          }
          const display = getDeliveryDisplay(delivery, t);
          return (
            <button
              type="button"
              className="ml-auto flex flex-col items-end gap-0.5 hover:underline"
              onClick={() => openDeliveries(row.original)}
              title={delivery.lastError ?? t`View deliveries`}
            >
              <StatusLabel shape={display.shape} tone={display.tone} className={cn(display.mono && "font-mono")}>
                {display.label}
              </StatusLabel>
              <span className="text-xs text-muted-foreground">
                {formatDeliveryTime(delivery.processedAt ?? delivery.updatedAt, language)}
              </span>
            </button>
          );
        },
      },
      {
        id: "menu",
        enableHiding: false,
        size: 48,
        header: () => null,
        cell: ({ row }) => (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground"
                  aria-label={t`Rule actions`}
                  title={t`Rule actions`}
                />
              }
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => navigate(`/webhooks/${row.original.id}`)}>{t`Edit rule`}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => openDeliveries(row.original)}>{t`View deliveries`}</DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  navigator.clipboard.writeText(row.original.id);
                  toast.success(t`Rule ID copied to clipboard`);
                }}
              >
                {t`Copy rule ID`}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setRuleToDelete(row.original)}>
                {t`Delete rule`}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      },
    ],
    // biome-ignore lint/correctness/useExhaustiveDependencies: handlers read the latest state when called.
    [t, language, eventTypes, conditionOptions, lastDeliveries, navigate]
  );

  const table = useReactTable({
    data: visibleRules,
    columns,
    getRowId: (rule) => rule.id,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    state: { globalFilter },
    onGlobalFilterChange: setGlobalFilter,
    globalFilterFn: (row, _columnId, filterValue) => {
      const query = String(filterValue ?? "").trim().toLowerCase();
      if (!query) return true;
      const rule = row.original;
      return [
        rule.name,
        rule.id,
        getEventName(rule.eventType, eventTypes),
        getEventLabel(rule.eventType, eventTypes, t),
        ...rule.actions.map((action) => (action.type === "webhook" ? action.config.url : action.config.to.join(" "))),
      ].some((value) => value.toLowerCase().includes(query));
    },
  });

  const exampleRequest = useMemo(() => {
    const webhookRule = rules.find(
      (rule) =>
        rule.actions.some((action) => action.type === "webhook") &&
        getSampleWebhookBody(getEventName(rule.eventType, eventTypes))
    );
    const action = webhookRule?.actions.find((entry) => entry.type === "webhook");
    const url = action?.type === "webhook" ? action.config.url : "https://example.com/webhook";
    const body =
      (webhookRule && getSampleWebhookBody(getEventName(webhookRule.eventType, eventTypes), activeTeam?.id)) ??
      getSampleWebhookBody("document.received", activeTeam?.id);
    return [`POST ${url}`, "X-Signature: sha256=<hex>", "", body ? formatSampleWebhookBody(body) : ""].join("\n");
  }, [rules, eventTypes, activeTeam?.id]);

  const enabledCount = rules.filter((rule) => rule.enabled).length;
  const viewLabels: Record<View, string> = {
    all: t`All`,
    webhook: t`Webhook`,
    email: t`Email`,
    failing: t`Failing`,
  };

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Rules and webhooks` }]}
      description={
        rules.length > 0
          ? t`Send events to your systems by webhook or email · ${rules.length} rules, ${enabledCount} enabled`
          : t`Send events to your systems by webhook or email.`
      }
      buttons={[
        <Button key="new" onClick={() => navigate("/webhooks/new")}>
          <Plus />
          {t`New rule`}
        </Button>,
      ]}
    >
      {isLoading ? (
        <div className="flex items-center justify-center py-8">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : rules.length === 0 ? (
        <div className="flex min-h-56 flex-col items-center justify-center rounded-lg border px-6 py-10 text-center">
          <h3 className="text-base font-semibold">{t`No webhooks or rules yet`}</h3>
          <p className="mt-2 max-w-xl text-sm text-muted-foreground">
            {t`Create a rule to send webhooks or trigger email automations when supported events happen.`}
          </p>
          <Button className="mt-5" onClick={() => navigate("/webhooks/new")}>
            <Plus />
            {t`New rule`}
          </Button>
        </div>
      ) : (
        <>
          <DataTableToolbar
            table={table}
            enableGlobalSearch
            searchPlaceholder={t`Rule name, URL or address`}
            filterColumns={[
              {
                id: "view",
                title: t`View`,
                component: (
                  <FilterTabs
                    value={view}
                    onValueChange={setView}
                    options={VIEWS.map((candidate) => ({
                      value: candidate,
                      label: viewLabels[candidate],
                      count: counts[candidate],
                      attention: candidate === "failing",
                    }))}
                  />
                ),
              },
              {
                id: "eventType",
                title: t`Event`,
                component: (
                  <Select value={eventFilter} onValueChange={(value) => setEventFilter(String(value ?? "all"))}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{t`All events`}</SelectItem>
                      {wildcardAvailable && (
                        <SelectItem value={wildcardEventType}>{t`All supported webhook events`}</SelectItem>
                      )}
                      {eventTypes.map((eventType) => (
                        <SelectItem key={eventType.type} value={eventType.type}>
                          {eventType.ui?.label ?? eventType.type}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ),
              },
              {
                id: "status",
                title: t`Status`,
                component: (
                  <Select
                    value={statusFilter}
                    onValueChange={(value) => setStatusFilter((value ?? "all") as StatusFilter)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{t`Enabled and disabled`}</SelectItem>
                      <SelectItem value="enabled">{t`Enabled`}</SelectItem>
                      <SelectItem value="disabled">{t`Disabled`}</SelectItem>
                    </SelectContent>
                  </Select>
                ),
              },
            ]}
          />
          <DataTable
            columns={columns}
            table={table}
            arrangement="edge"
            rowClassName={() => "cursor-pointer"}
            rowProps={(row) => ({
              onClick: (event) => {
                if (isInteractiveTarget(event.target)) return;
                navigate(`/webhooks/${row.original.id}`);
              },
            })}
          />
        </>
      )}

      <div className="grid gap-8 pt-4 lg:grid-cols-2 lg:gap-12">
        <DetailSection title={t`How a rule works`}>
          <ol className="flex flex-col gap-3">
            {[
              {
                title: t`An event happens`,
                description: t`A document is received, sent, labelled or its delivery status changes; a company verification finishes.`,
              },
              {
                title: t`The condition matches`,
                description: t`Filter on company, document type, sender or receiver address, delivery status or failure category.`,
              },
              {
                title: t`Every action runs`,
                description: t`A signed webhook or an email with the XML, PDF or document.json attached. Failed deliveries retry and show up in the delivery log.`,
              },
            ].map((step, index) => (
              <li key={step.title} className="flex gap-3">
                <span className="w-4 shrink-0 text-xs text-muted-foreground">{index + 1}</span>
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm font-semibold">{step.title}</span>
                  <span className="text-sm text-foreground/80">{step.description}</span>
                </div>
              </li>
            ))}
          </ol>
        </DetailSection>
        <DetailSection title={t`Webhook request`}>
          <CodeBlock code={exampleRequest} />
        </DetailSection>
      </div>

      <RuleDeliveriesDialog
        open={deliveriesRule !== null}
        deliveriesRule={deliveriesRule}
        deliveries={deliveries}
        deliveriesPage={deliveriesPage}
        deliveriesPageCount={deliveriesPageCount}
        deliveriesTotal={deliveriesTotal}
        onOpenChange={(open) => {
          if (!open) setDeliveriesRule(null);
        }}
        onFetchDeliveries={fetchDeliveries}
        onRetryDelivery={retryDelivery}
      />

      <AlertDialog open={ruleToDelete !== null} onOpenChange={(open) => !open && setRuleToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t`Delete rule`}</AlertDialogTitle>
            <AlertDialogDescription>
              {t`Are you sure you want to delete this rule? This action cannot be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>{t`Cancel`}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive-solid"
              disabled={isDeleting}
              onClick={() => ruleToDelete && deleteRule(ruleToDelete)}
            >
              {isDeleting && <Loader2 className="animate-spin" />}
              {t`Delete`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageTemplate>
  );
}
