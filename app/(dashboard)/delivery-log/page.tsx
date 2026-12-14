import { DataTable } from "@core/components/data-table";
import { DataTableToolbar } from "@core/components/data-table/toolbar";
import { DateTime } from "@core/components/date-time";
import { EntityPanel, useEntityPanel } from "@core/components/entity-panel";
import { FilterTabs } from "@core/components/filter-tabs";
import { PageTemplate } from "@core/components/page-template";
import { requestJson } from "@core/components/rules/rules-api";
import type { RuleDto } from "@core/components/rules/types";
import { Badge } from "@core/components/ui/badge";
import { Button } from "@core/components/ui/button";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { useActiveTeam } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";
import { DeliveryPanel } from "@peppol/components/delivery-log/delivery-panel";
import { useDeliveryTime } from "@peppol/components/delivery-log/delivery-time";
import { getDeliveryLogDisplay, getDeliveryTypeLabel, getDocumentLabel } from "@peppol/components/delivery-log/display";
import {
  DELIVERY_LOG_OUTCOMES,
  DELIVERY_LOG_TYPES,
  type DeliveryLogEntryDto,
} from "@peppol/components/delivery-log/types";
import { getEventName, useEventTypes } from "@peppol/components/rules/rules-data";
import { appFetch } from "@recommand/lib/client";
import { stringifyActionFailure } from "@recommand/lib/utils";
import {
  type ColumnDef,
  type ColumnFiltersState,
  getCoreRowModel,
  type Updater,
  useReactTable,
} from "@tanstack/react-table";
import { X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

const PAGE_SIZE = 50;
const OUTCOME_VIEWS = ["all", ...DELIVERY_LOG_OUTCOMES] as const;
type OutcomeView = (typeof OUTCOME_VIEWS)[number];
type TypeFilter = "all" | (typeof DELIVERY_LOG_TYPES)[number];

/** An endpoint as the list shows it: a URL without its scheme; an address as it is. */
function targetLabel(target: string) {
  return target.replace(/^https?:\/\//, "");
}

/** When a delivery was created: its time, and below it the day. */
function TimeCell({ value }: { value: string }) {
  const { time, day, full } = useDeliveryTime();
  return (
    <time dateTime={value} title={full(value)} className="flex flex-col items-end gap-0.5 text-sm">
      <span className="tabular-nums">{time(value)}</span>
      <span className="text-xs text-muted-foreground">{day(value)}</span>
    </time>
  );
}

/**
 * What the team's automation rules sent, by webhook or email, in one list. The
 * filters live in the URL
 * (`type`, `outcome`, `rule`, `document`), so other pages link to a filtered log,
 * and `delivery` opens one in the panel.
 */
export default function Page() {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  const [searchParams, setSearchParams] = useSearchParams();
  const eventTypes = useEventTypes();

  const outcomeParam = searchParams.get("outcome") as OutcomeView | null;
  const outcome: OutcomeView = outcomeParam && OUTCOME_VIEWS.includes(outcomeParam) ? outcomeParam : "all";
  const typeParam = searchParams.get("type") as TypeFilter | null;
  const type: TypeFilter = typeParam && (DELIVERY_LOG_TYPES as readonly string[]).includes(typeParam) ? typeParam : "all";
  const ruleId = searchParams.get("rule");
  const documentId = searchParams.get("document");
  const sinceParam = searchParams.get("since");
  const since = sinceParam && !Number.isNaN(Date.parse(sinceParam)) ? new Date(sinceParam).toISOString() : null;
  const testParam = searchParams.get("test");
  const test = testParam === "true" || testParam === "false" ? testParam : null;

  const [entries, setEntries] = useState<DeliveryLogEntryDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rules, setRules] = useState<RuleDto[]>([]);
  // Responses to an older filter are dropped when they arrive late.
  const requestId = useRef(0);

  const panel = useEntityPanel({ param: "delivery", visibleIds: isLoading ? null : entries.map((entry) => entry.id) });
  const openEntry = entries.find((entry) => entry.id === panel.openId) ?? null;

  const setParam = useCallback(
    (key: string, value: string | null) => {
      setSearchParams(
        (previous) => {
          // A select can report the value it already has, such as when it mounts; that keeps the open delivery.
          if ((previous.get(key) ?? "all") === (value || "all")) return previous;
          const next = new URLSearchParams(previous);
          if (!value || value === "all") next.delete(key);
          else next.set(key, value);
          next.delete("delivery");
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const fetchPage = useCallback(
    async (cursor: string | null) => {
      if (!activeTeam?.id) return null;
      const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (type !== "all") query.set("type", type);
      if (outcome !== "all") query.set("outcome", outcome);
      if (ruleId) query.set("ruleId", ruleId);
      if (documentId) query.set("documentId", documentId);
      if (since) query.set("since", since);
      if (test) query.set("test", test);
      if (cursor) query.set("cursor", cursor);
      const response = await appFetch(`/api/peppol/${activeTeam.id}/delivery-log?${query}`);
      const json = await response.json();
      if (!json.success) throw new Error(stringifyActionFailure(json.errors));
      return json as { entries: DeliveryLogEntryDto[]; nextCursor: string | null; total: number | null };
    },
    [activeTeam?.id, type, outcome, ruleId, documentId, since, test]
  );

  const reload = useCallback(async () => {
    // Until the team is known the list stays loading, so a linked delivery's panel is not closed as missing.
    if (!activeTeam?.id) return;
    const id = ++requestId.current;
    setIsLoading(true);
    setError(null);
    try {
      const page = await fetchPage(null);
      if (id !== requestId.current || !page) return;
      setEntries(page.entries);
      setNextCursor(page.nextCursor);
      setTotal(page.total);
    } catch (loadError) {
      console.error(loadError);
      if (id === requestId.current) setError(t`Failed to load the delivery log`);
    } finally {
      if (id === requestId.current) setIsLoading(false);
    }
  }, [activeTeam?.id, fetchPage, t]);

  useEffect(() => {
    reload();
  }, [reload]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || isLoadingMore) return;
    const id = requestId.current;
    setIsLoadingMore(true);
    try {
      const page = await fetchPage(nextCursor);
      if (id !== requestId.current || !page) return;
      setEntries((current) => [...current, ...page.entries]);
      setNextCursor(page.nextCursor);
      setError(null);
    } catch (loadError) {
      console.error(loadError);
      setError(t`Failed to load more deliveries`);
    } finally {
      setIsLoadingMore(false);
    }
  }, [fetchPage, nextCursor, isLoadingMore, t]);

  // The rules to filter on, by name.
  useEffect(() => {
    if (!activeTeam?.id) return;
    requestJson(`/${activeTeam.id}/rules`)
      .then((json) => setRules(json.success ? (json.rules as RuleDto[]) : []))
      .catch(() => setRules([]));
  }, [activeTeam?.id]);

  const columns = useMemo<ColumnDef<DeliveryLogEntryDto>[]>(
    () => [
      {
        id: "result",
        header: t`Result`,
        size: 120,
        meta: { label: t`Result` },
        cell: ({ row }) => {
          const display = getDeliveryLogDisplay(row.original, t);
          return (
            <StatusLabel
              shape={display.shape}
              tone={display.tone}
              className={cn("text-sm font-normal whitespace-nowrap", display.mono && "font-mono")}
            >
              {display.label}
            </StatusLabel>
          );
        },
      },
      {
        id: "type",
        header: t`Type`,
        size: 96,
        meta: { label: t`Type` },
        cell: ({ row }) => <Badge variant="tag">{getDeliveryTypeLabel(row.original, t)}</Badge>,
      },
      {
        id: "event",
        header: t`Event`,
        size: 320,
        meta: { label: t`Event` },
        cell: ({ row }) => {
          const entry = row.original;
          return (
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-mono text-sm">{getEventName(entry.eventType, eventTypes)}</span>
                {entry.isTest && (
                  <Badge variant="outline" className="h-4 px-1 text-[10px]">
                    {t`Test`}
                  </Badge>
                )}
              </span>
              {/* A test event names a sample document, which does not exist. */}
              {entry.document && (
                <span className="truncate text-xs text-muted-foreground">{getDocumentLabel(entry, t)}</span>
              )}
            </div>
          );
        },
      },
      {
        id: "rule",
        header: t`Rule`,
        size: 180,
        meta: { label: t`Rule` },
        cell: ({ row }) => (
          <span className="block truncate text-sm" title={row.original.ruleName}>
            {row.original.ruleName}
          </span>
        ),
      },
      {
        id: "target",
        header: t`Sent to`,
        meta: { label: t`Sent to` },
        cell: ({ row }) => (
          <span
            className="block max-w-72 truncate font-mono text-sm text-foreground/80"
            title={row.original.target ?? undefined}
          >
            {row.original.target ? targetLabel(row.original.target) : "—"}
          </span>
        ),
      },
      {
        id: "tries",
        header: () => <div className="text-right">{t`Tries`}</div>,
        size: 72,
        meta: { label: t`Tries` },
        cell: ({ row }) => {
          const entry = row.original;
          // Out of the maximum only while it will be tried again; once it got through or
          // was given up, how often it was tried.
          const willRetry = entry.status === "failed" || entry.status === "pending" || entry.status === "in_flight";
          const text = willRetry ? `${entry.attempts} / ${entry.maxAttempts}` : String(entry.attempts);
          return (
            <div
              className={cn(
                "text-right text-sm tabular-nums",
                entry.outcome === "failed" && "text-warning-foreground"
              )}
            >
              {text}
            </div>
          );
        },
      },
      {
        id: "time",
        header: () => <div className="text-right">{t`Time`}</div>,
        size: 120,
        meta: { label: t`Time` },
        cell: ({ row }) => <TimeCell value={row.original.createdAt} />,
      },
    ],
    [t, eventTypes]
  );

  // The toolbar's filters are the table's column filters, kept in the URL: the
  // server filters, so the table itself filters nothing.
  const columnFilters = useMemo<ColumnFiltersState>(
    () => [
      ...(type !== "all" ? [{ id: "type", value: [type] }] : []),
      ...(ruleId ? [{ id: "rule", value: [ruleId] }] : []),
    ],
    [type, ruleId]
  );
  const onColumnFiltersChange = useCallback(
    (updater: Updater<ColumnFiltersState>) => {
      const next = typeof updater === "function" ? updater(columnFilters) : updater;
      const valueOf = (id: string) => (next.find((filter) => filter.id === id)?.value as string[] | undefined)?.[0] ?? null;
      setSearchParams(
        (previous) => {
          const params = new URLSearchParams(previous);
          for (const [param, id] of [["type", "type"], ["rule", "rule"]] as const) {
            const value = valueOf(id);
            if (value) params.set(param, value);
            else params.delete(param);
          }
          if (params.toString() !== previous.toString()) params.delete("delivery");
          return params;
        },
        { replace: true }
      );
    },
    [columnFilters, setSearchParams]
  );

  const table = useReactTable({
    data: entries,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (entry) => entry.id,
    state: { columnFilters },
    onColumnFiltersChange,
    manualFiltering: true,
  });

  const outcomeLabels: Record<OutcomeView, string> = {
    all: t`All`,
    failed: t`Failed`,
    pending: t`Pending`,
    succeeded: t`Succeeded`,
  };
  const typeLabels: Record<(typeof DELIVERY_LOG_TYPES)[number], string> = {
    webhook: t`Webhook`,
    email: t`Email`,
  };
  const isFiltered =
    outcome !== "all" || type !== "all" || Boolean(ruleId) || Boolean(documentId) || Boolean(since) || Boolean(test);

  // Filters that come from a link rather than from the toolbar, each with a way to drop it.
  const chips: { key: string; label: ReactNode }[] = [];
  if (documentId) {
    const number = entries.find((entry) => entry.documentId === documentId)?.document?.number;
    chips.push({
      key: "document",
      label: (
        <>
          {t`Document`} <span className="font-mono text-xs">{number ?? documentId}</span>
        </>
      ),
    });
  }
  if (since) {
    chips.push({
      key: "since",
      label: (
        <>
          {t`Since`} <DateTime value={since} format="date" />
        </>
      ),
    });
  }
  if (test) {
    chips.push({ key: "test", label: test === "true" ? t`Tests only` : t`Real events only` });
  }

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Automation` }, { label: t`Delivery log` }]}
      description={t`Every webhook and email your automation rules sent, with its outcome.`}
      aside={
        <EntityPanel panel={panel}>
          {openEntry && (
            <DeliveryPanel
              entry={openEntry}
              eventTypes={eventTypes}
              onClose={() => panel.close()}
              onReplayed={reload}
            />
          )}
        </EntityPanel>
      }
    >
      <DataTableToolbar
        table={table}
        isFiltered={isFiltered}
        onReset={() => setSearchParams(new URLSearchParams(), { replace: true })}
        filterColumns={[
          {
            id: "outcome",
            title: t`Outcome`,
            component: (
              <FilterTabs
                value={outcome}
                onValueChange={(value) => setParam("outcome", value)}
                options={OUTCOME_VIEWS.map((candidate) => ({
                  value: candidate,
                  label: outcomeLabels[candidate],
                }))}
              />
            ),
          },
          {
            id: "type",
            title: t`Type`,
            single: true,
            options: DELIVERY_LOG_TYPES.map((candidate) => ({ value: candidate, label: typeLabels[candidate] })),
          },
          {
            id: "rule",
            title: t`Rule`,
            single: true,
            options: rules.map((rule) => ({ value: rule.id, label: rule.name })),
          },
          ...chips.map((chip) => ({
            id: chip.key,
            title: chip.key,
            component: (
              <Badge variant="outline" className="h-control gap-1.5 px-2 text-sm font-normal">
                {chip.label}
                <button
                  type="button"
                  aria-label={t`Remove this filter`}
                  onClick={() => setParam(chip.key, null)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </Badge>
            ),
          })),
        ]}
      />
      {error && !isLoading && entries.length === 0 ? (
        <div className="flex flex-col items-start gap-2 rounded-lg border p-4 text-sm">
          <p className="text-muted-foreground">{error}</p>
          <Button variant="outline" size="sm" onClick={reload}>{t`Try again`}</Button>
        </div>
      ) : (
        <DataTable
          columns={columns}
          table={table}
          arrangement="edge"
          isLoading={isLoading}
          rowClassName={() => "cursor-pointer"}
          rowProps={(row) => panel.rowProps(row.original.id)}
          keyboardNavigation
          scrollResetKey={`${type}|${outcome}|${ruleId}|${documentId}|${since}|${test}`}
          infiniteScroll={{
            hasMore: Boolean(nextCursor),
            isLoadingMore,
            onLoadMore: loadMore,
            totalCount: total,
            error,
            thresholdRows: 12,
          }}
        />
      )}
    </PageTemplate>
  );
}
