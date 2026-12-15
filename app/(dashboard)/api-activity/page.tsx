import { useApiKeys, CopyButton } from "@core/components/api-keys/api-key-shared";
import { CodeBlock } from "@core/components/code-block";
import { DataTable } from "@core/components/data-table";
import { ColumnHeader } from "@core/components/data-table/column-header";
import { CopyIdCell } from "@core/components/data-table/copy-id-cell";
import { DataTablePagination } from "@core/components/data-table/pagination";
import { DataTableToolbar, type FilterConfig } from "@core/components/data-table/toolbar";
import { DetailItem, DetailList, DetailSection } from "@core/components/detail-list";
import { EntityPanel, useEntityPanel } from "@core/components/entity-panel";
import { PageTemplate } from "@core/components/page-template";
import { SidePanel } from "@core/components/side-panel";
import { Button } from "@core/components/ui/button";
import { Input } from "@core/components/ui/input";
import { toast } from "@core/components/ui/sonner";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { useDataTableState } from "@core/hooks/use-data-table-state";
import { useDateFormat } from "@core/hooks/use-date-format";
import { useTranslation } from "@core/hooks/use-translation";
import { useActiveTeam } from "@core/hooks/user";
import { toIntlLocale } from "@core/lib/intl-locale";
import { parseCustomDateRange } from "@core/lib/custom-date-range";
import type { ApiRequestSort } from "@core/data/api-requests";
import type { ApiActivity } from "@peppol/api/api-activity";
import { ApiActivitySummary, type ApiActivitySummaryQuery } from "@peppol/components/api-activity/api-activity-summary";
import { rc } from "@recommand/lib/client";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { type ColumnDef, getCoreRowModel, type SortingState, type Updater, useReactTable } from "@tanstack/react-table";
import { Loader2, X } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

const client = rc<ApiActivity>("v1");

const PAGE_SIZE = 50;
const RETENTION_DAYS = 30;
const URL_FILTERS = ["apiKeyId", "status", "method", "occurredAt", "documentId"] as const;
const DATE_RANGES = ["today", "7d", "30d"] as const;

/** The columns the list sorts on, with the order the server sorts them in. */
const SORTS: Record<string, { asc: ApiRequestSort; desc: ApiRequestSort }> = {
  duration: { asc: "durationMs", desc: "-durationMs" },
  occurredAt: { asc: "occurredAt", desc: "-occurredAt" },
};
const DEFAULT_SORTING: SortingState = [{ id: "occurredAt", desc: true }];

type ApiRequestDetail = ApiRequest & { requestBody: string | null; requestBodySize: number | null };

const pathWithQuery = (request: Pick<ApiRequest, "path" | "query">) =>
  request.query ? `${request.path}?${request.query}` : request.path;

/** A kept body, indented when it is JSON. */
function formatBody(body: string) {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

function bodyContentType(body: string) {
  try {
    JSON.parse(body);
    return "application/json";
  } catch {
    return body.trimStart().startsWith("<") ? "application/xml" : "text/plain";
  }
}

const formatBytes = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export type ApiRequest = {
  id: string;
  occurredAt: string;
  method: string;
  route: string;
  path: string;
  query: string | null;
  status: number;
  durationMs: number;
  apiKeyId: string;
  apiKeyName: string | null;
  documentId: string | null;
  errorMessage: string | null;
};

/** The period a date filter value covers: a preset, or a custom range of whole days. */
function periodQuery(value: string | undefined): { from?: string; to?: string } {
  const custom = parseCustomDateRange(value);
  if (custom) {
    const to = new Date(custom.to);
    to.setDate(to.getDate() + 1);
    return { from: custom.from.toISOString(), to: to.toISOString() };
  }
  if (!DATE_RANGES.includes(value as (typeof DATE_RANGES)[number])) return {};
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  if (value === "7d") from.setDate(from.getDate() - 6);
  if (value === "30d") from.setDate(from.getDate() - 29);
  return { from: from.toISOString() };
}

const isFailure = (status: number) => status >= 400;

function StatusCell({ status }: { status: number }) {
  return (
    <StatusLabel tone={isFailure(status) ? "attention" : "normal"} className="font-mono text-sm font-normal">
      {status}
    </StatusLabel>
  );
}

function Endpoint({ request }: { request: Pick<ApiRequest, "method" | "route"> }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2 font-mono text-sm">
      <span className="w-12 shrink-0 text-xs font-medium text-muted-foreground">{request.method}</span>
      <span className="truncate" title={request.route}>
        {request.route}
      </span>
    </span>
  );
}

function RequestPath({ request }: { request: Pick<ApiRequest, "method" | "route" | "path" | "query"> }) {
  return (
    <span className="flex min-w-0 items-center gap-2 font-mono text-sm">
      <span className="w-12 shrink-0 text-xs font-medium text-muted-foreground">{request.method}</span>
      <span className="truncate" title={request.route}>
        {pathWithQuery(request)}
      </span>
    </span>
  );
}

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** The time of a request with its day: Today 14:03:27, Yesterday 09:12:44, Dec 13 09:12:44. */
function RequestTime({ value }: { value: string }) {
  const { language, format } = useDateFormat();
  const date = new Date(value);
  const days = Math.round((startOfDay(date) - startOfDay(new Date())) / 86_400_000);
  const locale = toIntlLocale(language);
  const day =
    days === 0 || days === -1
      ? capitalize(new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(days, "day"))
      : format(date, "compact");
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(date);
  return (
    <time
      dateTime={date.toISOString()}
      title={format(date, "dateTimeFull")}
      className="text-sm whitespace-nowrap text-muted-foreground tabular-nums"
    >
      {day} {time}
    </time>
  );
}

const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

/**
 * The request as a cURL command, to send it again. A failed request sends the
 * body that was kept of it, with its redacted values to fill in; any other
 * request that has a body reads it from a file the user supplies.
 */
function toCurl(
  request: Pick<ApiRequest, "method" | "path" | "query" | "apiKeyId"> & { requestBody?: string | null },
  keyType: "basic" | "jwt" | undefined
) {
  const lines = [`curl -X ${request.method} ${shellQuote(`${window.location.origin}${pathWithQuery(request)}`)}`];
  lines.push(keyType === "jwt" ? `-H "Authorization: Bearer $RECOMMAND_API_TOKEN"` : `-u "${request.apiKeyId}:$RECOMMAND_API_SECRET"`);
  if (request.requestBody) {
    lines.push(`-H 'Content-Type: ${bodyContentType(request.requestBody)}'`, `-d ${shellQuote(request.requestBody)}`);
  } else if (["POST", "PUT", "PATCH"].includes(request.method)) {
    lines.push(`-H 'Content-Type: application/json'`, "-d @request.json");
  }
  return lines.join(" \\\n  ");
}

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

export default function Page() {
  const { t } = useTranslation();
  const { formatDateRange } = useDateFormat();
  const activeTeam = useActiveTeam();
  const { apiKeys } = useApiKeys(activeTeam?.id);
  const {
    page,
    paginationState,
    onPaginationChange,
    columnFilters,
    setColumnFilters,
    columnVisibility,
    setColumnVisibility,
    sortingState,
    updateSearchParams,
  } = useDataTableState({
    tableId: "api-activity",
    defaultLimit: PAGE_SIZE,
    defaultSorting: DEFAULT_SORTING,
    urlFilters: URL_FILTERS,
  });
  const panel = useEntityPanel({ param: "request" });

  const [requests, setRequests] = useState<ApiRequest[]>([]);
  const [total, setTotal] = useState(0);
  const [pageCount, setPageCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState("");

  const values = useCallback(
    (id: (typeof URL_FILTERS)[number]) =>
      (columnFilters.find((filter) => filter.id === id)?.value as string[] | undefined) ?? [],
    [columnFilters]
  );
  const documentId = values("documentId")[0];

  const sort = useMemo(() => {
    const [first] = sortingState;
    const order = first ? SORTS[first.id] : undefined;
    return order ? (first.desc ? order.desc : order.asc) : undefined;
  }, [sortingState]);

  // A new order starts again on the first page
  const onSortingChange = useCallback(
    (updater: Updater<SortingState>) => {
      const sorting = typeof updater === "function" ? updater(sortingState) : updater;
      updateSearchParams((params) => {
        if (sorting.length > 0) params.set("sort", sorting.map((entry) => `${entry.id}.${entry.desc ? "desc" : "asc"}`).join(","));
        else params.delete("sort");
        params.delete("page");
      });
    },
    [sortingState, updateSearchParams]
  );

  const query = useMemo(
    () => ({
      page,
      ...(sort ? { sort } : {}),
      limit: paginationState.pageSize,
      ...(values("apiKeyId").length ? { apiKeyId: values("apiKeyId") } : {}),
      ...(values("status").length ? { status: values("status") } : {}),
      ...(values("method").length ? { method: values("method") } : {}),
      ...(documentId ? { documentId } : {}),
      ...periodQuery(values("occurredAt")[0]),
    }),
    [page, paginationState.pageSize, values, documentId, sort]
  );

  // The list's filters apart from status, sorting and paging: the summary's own reloads follow these alone
  const summaryQuery = useMemo<ApiActivitySummaryQuery>(
    () => ({
      ...(values("apiKeyId").length ? { apiKeyId: values("apiKeyId") } : {}),
      ...(values("method").length ? { method: values("method") } : {}),
      ...(documentId ? { documentId } : {}),
      ...periodQuery(values("occurredAt")[0]),
    }),
    [values, documentId]
  );

  // What the figures cover, such as "Last 7 days · all API keys"
  const summaryScope = useMemo(() => {
    const period = values("occurredAt")[0];
    const custom = parseCustomDateRange(period);
    const keys = values("apiKeyId");
    const methods = values("method");
    const keyName = (id: string) => apiKeys.find((key) => key.id === id)?.name || t`Deleted key`;
    return [
      custom
        ? formatDateRange(custom.from, custom.to)
        : period === "today"
          ? t`Today`
          : period === "7d"
            ? t`Last 7 days`
            : t`Last ${RETENTION_DAYS} days`,
      keys.length === 0 ? t`all API keys` : keys.length === 1 ? keyName(keys[0]) : t`${keys.length} API keys`,
      ...(methods.length ? [methods.join(", ")] : []),
      ...(documentId ? [t`one document`] : []),
    ].join(" · ");
  }, [values, documentId, apiKeys, formatDateRange, t]);

  useEffect(() => {
    if (!activeTeam?.id) return;
    let cancelled = false;
    setIsLoading(true);
    (async () => {
      try {
        const response = await client[":teamId"]["api-activity"].$get({ param: { teamId: activeTeam.id }, query });
        const json = await response.json();
        if (cancelled) return;
        if (!json.success) {
          toast.error(stringifyActionFailure(json.errors));
          return;
        }
        setRequests(json.requests);
        setTotal(json.pagination.total);
        setPageCount(json.pagination.totalPages);
      } catch {
        if (!cancelled) toast.error(t`Failed to load API activity`);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTeam?.id, query, t]);

  const columns = useMemo<ColumnDef<ApiRequest>[]>(
    () => [
      {
        id: "status",
        header: t`Status`,
        size: 90,
        enableHiding: false,
        cell: ({ row }) => <StatusCell status={row.original.status} />,
      },
      {
        id: "method",
        header: t`Request`,
        enableHiding: false,
        // Takes the width the other columns leave, and truncates the path only when it does not fit
        meta: { widthPercent: 100, cellStyle: { maxWidth: 0 } },
        cell: ({ row }) => <RequestPath request={row.original} />,
      },
      {
        id: "apiKeyId",
        meta: { label: t`API key` },
        header: t`API key`,
        cell: ({ row }) => (
          <div className="flex max-w-48 min-w-0 flex-col gap-0.5">
            {row.original.apiKeyName ? (
              <span className="truncate text-sm">{row.original.apiKeyName}</span>
            ) : (
              <span className="truncate text-sm text-muted-foreground">{t`Deleted key`}</span>
            )}
            <CopyIdCell
              value={row.original.apiKeyId}
              label={t`Copy key ID`}
              message={t`Key ID copied to clipboard`}
              className="self-start text-xs text-muted-foreground"
            />
          </div>
        ),
      },
      {
        id: "duration",
        accessorFn: (request) => request.durationMs,
        meta: { label: t`Duration` },
        header: ({ column }) => <ColumnHeader column={column} title={t`Duration`} className="justify-end" />,
        size: 90,
        cell: ({ row }) => (
          <div className="text-right text-sm whitespace-nowrap tabular-nums">{t`${row.original.durationMs} ms`}</div>
        ),
      },
      {
        id: "occurredAt",
        accessorFn: (request) => request.occurredAt,
        meta: { label: t`Time` },
        header: ({ column }) => <ColumnHeader column={column} title={t`Time`} className="justify-end" />,
        size: 160,
        cell: ({ row }) => (
          <div className="text-right">
            <RequestTime value={row.original.occurredAt} />
          </div>
        ),
      },
      // Filtered on, never shown
      { id: "documentId", enableHiding: false },
    ],
    [t]
  );

  const table = useReactTable({
    data: requests,
    columns,
    getRowId: (request) => request.id,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    manualFiltering: true,
    pageCount,
    rowCount: total,
    onPaginationChange,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    manualSorting: true,
    onSortingChange,
    state: {
      sorting: sortingState,
      pagination: paginationState,
      columnFilters,
      columnVisibility: { ...columnVisibility, documentId: false },
    },
  });

  const filterColumns: FilterConfig<ApiRequest>[] = [
    {
      id: "occurredAt",
      title: t`Period`,
      single: true,
      customDateRange: true,
      options: [
        { label: t`Today`, value: "today" },
        { label: t`Last 7 days`, value: "7d" },
        { label: t`Last 30 days`, value: "30d" },
      ],
    },
    {
      id: "status",
      title: t`Status`,
      options: [
        { label: t`2xx Success`, value: "2xx" },
        { label: t`4xx Client error`, value: "4xx" },
        { label: t`5xx Server error`, value: "5xx" },
      ],
    },
    {
      id: "apiKeyId",
      title: t`API key`,
      options: apiKeys.map((key) => ({ label: key.name || key.id, value: key.id })),
    },
    {
      id: "method",
      title: t`Method`,
      options: ["GET", "POST", "PUT", "PATCH", "DELETE"].map((method) => ({ label: method, value: method })),
    },
    ...(documentId
      ? [
          {
            id: "documentId",
            title: t`Document`,
            component: (
              <Button
                variant="outline"
                className="border-primary bg-active font-normal"
                onClick={() => setColumnFilters((filters) => filters.filter((filter) => filter.id !== "documentId"))}
              >
                {t`Document`} <span className="font-mono text-xs">{documentId}</span>
                <X className="size-3.5" />
              </Button>
            ),
          },
        ]
      : []),
  ];

  const onSearch = (event: FormEvent) => {
    event.preventDefault();
    const id = search.trim();
    if (!id) return;
    panel.open(id);
  };

  const openRequest = panel.openId ? (requests.find((request) => request.id === panel.openId) ?? null) : null;

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Developer` }, { label: t`API activity` }]}
      description={t`The requests made with your API keys · kept for ${RETENTION_DAYS} days`}
      aside={
        <EntityPanel panel={panel}>
          {panel.openId && (
            <ApiRequestPanel
              key={panel.openId}
              requestId={panel.openId}
              loaded={openRequest}
              teamId={activeTeam?.id}
              keyType={(request: ApiRequest) => apiKeys.find((key) => key.id === request.apiKeyId)?.type}
              onClose={() => panel.close()}
            />
          )}
        </EntityPanel>
      }
    >
      <div className="flex flex-col gap-4">
        <ApiActivitySummary teamId={activeTeam?.id} query={summaryQuery} scope={summaryScope} />
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <form onSubmit={onSearch} className="w-full sm:w-[250px] sm:min-w-36 sm:shrink">
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              data-table-search=""
              placeholder={t`Find a request ID…`}
              aria-label={t`Request ID`}
              className="w-full font-mono"
            />
          </form>
          <div className="min-w-0 flex-1">
            <DataTableToolbar table={table} filterColumns={filterColumns} wrap={false} />
          </div>
        </div>

        {isLoading && requests.length === 0 ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : total === 0 ? (
          <p className="rounded-lg border px-4 py-6 text-sm text-muted-foreground">
            {columnFilters.length > 0
              ? t`No requests match these filters.`
              : t`No requests yet. Requests made with one of your API keys show up here within a few seconds, with their status, duration and error. They are kept for ${RETENTION_DAYS} days.`}
          </p>
        ) : (
          <>
            <DataTable
              columns={columns}
              table={table}
              arrangement="edge"
              rowProps={(row) => panel.rowProps(row.original.id)}
              keyboardNavigation
            />
            <DataTablePagination table={table} variant="compact" />
          </>
        )}
      </div>
    </PageTemplate>
  );
}

function ApiRequestPanel({
  requestId,
  loaded,
  teamId,
  keyType,
  onClose,
}: {
  requestId: string;
  /** The request as the list loaded it, when it is on the current page. */
  loaded: ApiRequest | null;
  teamId?: string;
  /** How the request's key authenticates, when the key still exists. */
  keyType: (request: ApiRequest) => "basic" | "jwt" | undefined;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { format } = useDateFormat();
  // The list has no bodies, so the request is fetched even when the list has it
  const [fetched, setFetched] = useState<ApiRequestDetail | null>(null);
  const [notFound, setNotFound] = useState(false);
  const request: ApiRequest | null = fetched ?? loaded;

  useEffect(() => {
    if (!teamId) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await client[":teamId"]["api-activity"][":requestId"].$get({
          param: { teamId, requestId },
        });
        const json = await response.json();
        if (cancelled) return;
        if (json.success) setFetched(json.request);
        else setNotFound(true);
      } catch {
        if (!cancelled) setNotFound(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [teamId, requestId]);

  if (!request) {
    return (
      <SidePanel title={<span className="font-mono text-base">{requestId}</span>} onClose={onClose}>
        {notFound ? (
          <p className="px-6 py-4 text-sm text-muted-foreground">
            {t`No request with this ID was made with one of this team's API keys in the last ${RETENTION_DAYS} days.`}
          </p>
        ) : (
          <div className="flex justify-center py-8">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        )}
      </SidePanel>
    );
  }

  return (
    <SidePanel
      eyebrow={<StatusCell status={request.status} />}
      title={<Endpoint request={request} />}
      subtitle={format(request.occurredAt, "dateTimeFull")}
      onClose={onClose}
      footer={
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            navigator.clipboard.writeText(toCurl(fetched ?? request, keyType(request)));
            toast.success(t`cURL command copied to clipboard`);
          }}
        >
          {t`Copy as cURL`}
        </Button>
      }
    >
      <DetailSection title={t`Request`}>
        <DetailList>
          <DetailItem label={t`Request ID`} mono>
            <span className="inline-flex items-center gap-1">
              {request.id}
              <CopyButton value={request.id} message={t`Request ID copied to clipboard`} />
            </span>
          </DetailItem>
          <DetailItem label={t`Path`} mono>
            <span className="break-all">{pathWithQuery(request)}</span>
          </DetailItem>
          <DetailItem label={t`Status`}>
            <StatusCell status={request.status} />
          </DetailItem>
          <DetailItem label={t`Duration`}>{t`${request.durationMs} ms`}</DetailItem>
          <DetailItem label={t`API key`}>
            {request.apiKeyName ? (
              <Link className="text-primary hover:underline" to={`/api-keys/${request.apiKeyId}`}>
                {request.apiKeyName}
              </Link>
            ) : (
              <span className="font-mono text-xs">{t`${request.apiKeyId} (deleted)`}</span>
            )}
          </DetailItem>
          {request.documentId && (
            <DetailItem label={t`Document`} mono>
              <Link className="text-primary hover:underline" to={`/documents/${request.documentId}`}>
                {request.documentId}
              </Link>
            </DetailItem>
          )}
        </DetailList>
      </DetailSection>
      {request.errorMessage && (
        <DetailSection title={t`Error`}>
          <p className="text-sm whitespace-pre-wrap text-warning-foreground">{request.errorMessage}</p>
        </DetailSection>
      )}
      {request.status >= 400 && fetched && (fetched.requestBody || fetched.requestBodySize) ? (
        <DetailSection title={t`Request body`}>
          {fetched.requestBody ? (
            <CodeBlock
              code={formatBody(fetched.requestBody)}
              copyable
              className="[&_pre]:max-h-96 [&_pre]:overflow-y-auto"
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {t`The body of ${formatBytes(fetched.requestBodySize ?? 0)} was too large to keep.`}
            </p>
          )}
        </DetailSection>
      ) : null}
    </SidePanel>
  );
}
