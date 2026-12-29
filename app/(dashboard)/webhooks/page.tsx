import { RequirePermission } from "@core/components/no-access";
import { CodeBlock } from "@core/components/code-block";
import { ConfirmDialog } from "@core/components/confirm-dialog";
import { DataTable } from "@core/components/data-table";
import { DataTableToolbar } from "@core/components/data-table/toolbar";
import { DateTime } from "@core/components/date-time";
import { DetailSection } from "@core/components/detail-list";
import { FilterTabs } from "@core/components/filter-tabs";
import { PageTemplate } from "@core/components/page-template";
import { wildcardEventType } from "@core/components/rules/rule-constants";
import { requestJson } from "@core/components/rules/rules-api";
import type { RuleDeliveryDto, RuleDto } from "@core/components/rules/types";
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
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@core/components/ui/empty";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@core/components/ui/select";
import { toast } from "@core/components/ui/sonner";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { Switch } from "@core/components/ui/switch";
import { useDataTableState } from "@core/hooks/use-data-table-state";
import { CopyIdCell } from "@core/components/data-table/copy-id-cell";
import { useActiveTeam, usePermissionChecker } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import { isInteractiveTarget } from "@core/lib/dom";
import { cn } from "@core/lib/utils";
import {
  describeActionTarget,
  describeCondition,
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
import { Loader2, MoreHorizontal, Plus, Webhook } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

const VIEWS = ["all", "webhook", "email", "failing"] as const;
type View = (typeof VIEWS)[number];
const STATUS_FILTERS = ["all", "enabled", "disabled"] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

/** The page of a rule with its deliveries open. */
function deliveriesHref(ruleId: string) {
  return `/webhooks/${ruleId}?tab=deliveries`;
}

export default function Page() {
  return (
    <RequirePermission permission="core.rules.read">
      <RulesPage />
    </RequirePermission>
  );
}

function RulesPage() {
  const { t } = useTranslation();
  const hasPermission = usePermissionChecker();
  const canEdit = hasPermission("core.rules.write");
  const canDelete = hasPermission("core.rules.delete");
  const navigate = useNavigate();
  const activeTeam = useActiveTeam();
  const { eventTypes, conditionOptions, wildcardAvailable, loaded: ruleContextLoaded } = useRuleContext();
  const [searchParams, setSearchParams] = useSearchParams();
  const { columnVisibility, setColumnVisibility } = useDataTableState({
    tableId: "rules",
    defaultColumnVisibility: { ruleId: false, updatedAt: false },
  });

  const [rules, setRules] = useState<RuleDto[]>([]);
  const [lastDeliveries, setLastDeliveries] = useState<Record<string, RuleDeliveryDto | undefined>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [globalFilter, setGlobalFilter] = useState("");
  const [ruleToDelete, setRuleToDelete] = useState<RuleDto | null>(null);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  // The confirmation opens once the row's menu has closed, so the menu handing
  // the focus back to its trigger cannot take it from the dialog.
  const afterMenuCloseRef = useRef<(() => void) | null>(null);

  const viewParam = searchParams.get("view") as View | null;
  const view: View = viewParam && VIEWS.includes(viewParam) ? viewParam : "all";
  const eventFilter = searchParams.get("event") ?? "all";
  const statusParam = searchParams.get("status") as StatusFilter | null;
  const statusFilter: StatusFilter = statusParam && STATUS_FILTERS.includes(statusParam) ? statusParam : "all";
  const setFilterParam = useCallback(
    (key: string, value: string) => {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (value === "all") next.delete(key);
          else next.set(key, value);
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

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

  // Throws when the rule is not deleted, so the confirmation shows why.
  async function deleteRule(rule: RuleDto) {
    if (!activeTeam?.id) throw new Error(t`No active team selected`);
    const json = await requestJson(`/${activeTeam.id}/rules/${rule.id}`, { method: "DELETE" }).catch((error) => {
      console.error(error);
      throw new Error(t`Failed to delete rule`);
    });
    if (!json.success) throw new Error(stringifyActionFailure(json.errors));
    toast.success(t`Rule deleted successfully`);
    await fetchRules();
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

  // biome-ignore lint/correctness/useExhaustiveDependencies: handlers read the latest state when called.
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
            disabled={!canEdit}
            onCheckedChange={(checked) => setEnabled(row.original, checked)}
            aria-label={row.original.enabled ? t`Disable rule` : t`Enable rule`}
          />
        ),
      },
      {
        id: "rule",
        accessorFn: (rule) => rule.name,
        header: t`Rule`,
        meta: { label: t`Rule`, widthPercent: 18 },
        cell: ({ row }) => (
          <div className={cn("min-w-0 truncate font-medium", !row.original.enabled && "text-muted-foreground")}>
            {row.original.name}
          </div>
        ),
      },
      {
        id: "ruleId",
        accessorFn: (rule) => rule.id,
        header: t`Rule ID`,
        meta: { label: t`Rule ID` },
        size: 180,
        cell: ({ row }) => (
          <CopyIdCell value={row.original.id} label={t`Copy rule ID`} message={t`Rule ID copied to clipboard`} />
        ),
      },
      {
        id: "event",
        accessorFn: (rule) => getEventName(rule.eventType, eventTypes),
        header: t`Event`,
        meta: { label: t`Event`, widthPercent: 16 },
        cell: ({ row }) =>
          row.original.eventType === wildcardEventType ? (
            <span className="text-sm">{t`All supported webhook events`}</span>
          ) : (
            <span
              className={cn("font-mono text-sm", !row.original.enabled && "text-muted-foreground")}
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
        meta: { label: t`Condition`, widthPercent: 20 },
        cell: ({ getValue }) => (
          <span className="line-clamp-2 text-sm whitespace-normal text-foreground/80">{getValue() as string}</span>
        ),
      },
      {
        id: "actions",
        accessorFn: (rule) => rule.actions.map(describeActionTarget).join(" "),
        header: t`Actions`,
        meta: { label: t`Actions`, widthPercent: 20 },
        cell: ({ row }) => (
          <div className="flex min-w-0 flex-col gap-1">
            {row.original.actions.map((action, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: actions have no identity of their own.
              <div key={index} className="flex min-w-0 items-center gap-2">
                <Badge variant="tag">{action.type === "webhook" ? t`Webhook` : t`Email`}</Badge>
                <span
                  className="truncate font-mono text-sm text-foreground/80"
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
            return <div className="text-right text-sm text-muted-foreground">{t`No deliveries yet`}</div>;
          }
          const display = getDeliveryDisplay(delivery, t);
          return (
            <Link
              to={deliveriesHref(row.original.id)}
              className="ml-auto flex w-fit flex-col items-end gap-0.5 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              title={delivery.lastError ?? t`View deliveries`}
            >
              <StatusLabel shape={display.shape} tone={display.tone} className={cn("text-sm font-normal whitespace-nowrap", display.mono && "font-mono")}>
                {display.label}
              </StatusLabel>
              <DateTime
                value={delivery.processedAt ?? delivery.updatedAt}
                format="compact"
                className="text-xs text-muted-foreground"
              />
            </Link>
          );
        },
      },
      {
        id: "updatedAt",
        accessorFn: (rule) => rule.updatedAt ?? rule.createdAt,
        header: () => <div className="text-right">{t`Updated`}</div>,
        meta: { label: t`Updated` },
        size: 96,
        cell: ({ row }) => (
          <DateTime
            value={row.original.updatedAt ?? row.original.createdAt}
            format="compact"
            className="block text-right text-sm whitespace-nowrap text-muted-foreground"
          />
        ),
      },
      {
        id: "menu",
        enableHiding: false,
        size: 48,
        header: () => null,
        cell: ({ row }) => (
          <RowMenu
            label={t`Rule actions`}
            onOpenChange={(open) => {
              if (open) afterMenuCloseRef.current = null;
            }}
            onClosed={() => {
              const action = afterMenuCloseRef.current;
              afterMenuCloseRef.current = null;
              action?.();
            }}
          >
            <DropdownMenuItem onClick={() => navigate(`/webhooks/${row.original.id}`)}>{canEdit ? t`Edit rule` : t`View rule`}</DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate(deliveriesHref(row.original.id))}>
              {t`View deliveries`}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                navigator.clipboard.writeText(row.original.id);
                toast.success(t`Rule ID copied to clipboard`);
              }}
            >
              {t`Copy rule ID`}
            </DropdownMenuItem>
            {canDelete && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => {
                    afterMenuCloseRef.current = () => {
                      setRuleToDelete(row.original);
                      setIsDeleteOpen(true);
                    };
                  }}
                >
                  {t`Delete rule`}
                </DropdownMenuItem>
              </>
            )}
          </RowMenu>
        ),
      },
    ],
    [t, eventTypes, conditionOptions, lastDeliveries, navigate, canEdit, canDelete]
  );

  const table = useReactTable({
    data: visibleRules,
    columns,
    getRowId: (rule) => rule.id,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    state: { globalFilter, columnVisibility },
    onGlobalFilterChange: setGlobalFilter,
    onColumnVisibilityChange: setColumnVisibility,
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
      (webhookRule && getSampleWebhookBody(getEventName(webhookRule.eventType, eventTypes))) ??
      getSampleWebhookBody("document.received");
    return [`POST ${url}`, "X-Signature: sha256=<hex>", "", body ? formatSampleWebhookBody(body) : ""].join("\n");
  }, [rules, eventTypes]);

  const enabledCount = rules.filter((rule) => rule.enabled).length;
  const viewLabels: Record<View, string> = {
    all: t`All`,
    webhook: t`Webhook`,
    email: t`Email`,
    failing: t`Failing`,
  };

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Automation` }, { label: t`Rules and webhooks` }]}
      description={
        rules.length === 1
          ? t`Send events to your systems by webhook or email · 1 rule, ${enabledCount} enabled`
          : rules.length > 1
            ? t`Send events to your systems by webhook or email · ${rules.length} rules, ${enabledCount} enabled`
            : t`Send events to your systems by webhook or email.`
      }
      controls={canEdit ? <Button onClick={() => navigate("/webhooks/new")}>{t`New rule`}</Button> : undefined}
    >
      {/* Until the names of companies and other condition values are in, a condition would show raw IDs. */}
      {isLoading || !ruleContextLoaded ? (
        <div className="flex items-center justify-center py-8">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : rules.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Webhook />
            </EmptyMedia>
            <EmptyTitle>{t`No webhooks or rules yet`}</EmptyTitle>
            {canEdit && (
              <EmptyDescription>
                {t`Create a rule to send webhooks or trigger email automations when supported events happen.`}
              </EmptyDescription>
            )}
          </EmptyHeader>
          {canEdit && (
            <EmptyContent>
              <Button onClick={() => navigate("/webhooks/new")}>
                <Plus />
                {t`New rule`}
              </Button>
            </EmptyContent>
          )}
        </Empty>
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
                    onValueChange={(value) => setFilterParam("view", value)}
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
                  <Select value={eventFilter} onValueChange={(value) => setFilterParam("event", String(value ?? "all"))}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectItem value="all">{t`All events`}</SelectItem>
                      <SelectSeparator />
                      {wildcardAvailable && (
                        <SelectItem value={wildcardEventType}>{t`Rules for every event`}</SelectItem>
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
                    onValueChange={(value) => setFilterParam("status", String(value ?? "all"))}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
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
                if (isInteractiveTarget(event.target, event.currentTarget)) return;
                navigate(`/webhooks/${row.original.id}`);
              },
            })}
            keyboardNavigation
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

      <ConfirmDialog
        open={isDeleteOpen}
        onOpenChange={setIsDeleteOpen}
        title={t`Delete rule`}
        description={t`"${ruleToDelete?.name ?? ""}" stops running and its delivery history is deleted. This cannot be undone.`}
        confirmButtonText={t`Delete rule`}
        onConfirm={() => (ruleToDelete ? deleteRule(ruleToDelete) : undefined)}
      />
    </PageTemplate>
  );
}

/**
 * The menu of a row. Closing it hands the focus back to the row rather than to
 * the menu's button, so the arrow keys go on through the list and Enter opens
 * the row instead of the menu again.
 */
function RowMenu({
  label,
  onOpenChange,
  onClosed,
  children,
}: {
  label: string;
  onOpenChange: (open: boolean) => void;
  /** Runs once the menu has closed and handed the focus back. */
  onClosed: () => void;
  children: ReactNode;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(open) => {
        if (!open) onClosed();
      }}
    >
      <DropdownMenuTrigger
        render={
          <Button
            ref={triggerRef}
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label={label}
            title={label}
          />
        }
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        finalFocus={() => {
          // Focus the user moved on to something else, such as the search field, stays there.
          const active = document.activeElement;
          const movedOn =
            active instanceof HTMLElement &&
            active !== document.body &&
            active !== triggerRef.current &&
            !active.closest('[data-slot="dropdown-menu-content"]');
          if (movedOn) return false;
          return triggerRef.current?.closest<HTMLElement>("tr[tabindex]") ?? true;
        }}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
