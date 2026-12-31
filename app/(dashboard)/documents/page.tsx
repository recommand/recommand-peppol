import { RequirePermission } from "@core/components/no-access";
import { PageTemplate } from "@core/components/page-template";
import { rc } from "@recommand/lib/client";
import { useEffect, useState, useCallback, useMemo, useRef, type MouseEvent } from "react";
import { DataTable } from "@core/components/data-table";
import {
  type ColumnDef,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import type { ColumnFiltersState, RowSelectionState, SortingState, Updater } from "@tanstack/react-table";
import { useDataTableState } from "@core/hooks/use-data-table-state";
import { CopyIdCell } from "@core/components/data-table/copy-id-cell";
import { Button } from "@core/components/ui/button";
import { toast } from "@core/components/ui/sonner";
import { useActiveTeam, usePermissionChecker } from "@core/hooks/user";
import { Loader2, FolderArchive, Tag, CheckCheck, Mail, MailOpen, Download, ChevronDown, Copy, Trash2, X, FileDown } from "lucide-react";
import { useIsPlayground } from "@peppol/lib/client/playgrounds";
import { stringifyActionFailure } from "@recommand/lib/utils";
import type { TransmittedDocumentWithoutBody } from "@peppol/data/transmitted-documents";
import type { TransmittedDocuments } from "@peppol/api/documents";
import type { Companies } from "@peppol/api/companies";
import type { Labels } from "@peppol/api/labels";
import { ColumnHeader } from "@core/components/data-table/column-header";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@core/components/ui/hover-card";
import {
  DataTableToolbar,
  type FilterConfig,
} from "@core/components/data-table/toolbar";
import { LabelBadge } from "@peppol/components/label-badge";
import { DocumentLabelPicker } from "@peppol/components/document-label-picker";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@core/components/ui/dropdown-menu";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@core/components/ui/context-menu";
import { isDialogOpen, isInteractiveTarget, isTypingTarget } from "@core/lib/dom";
import type { Label } from "@peppol/types/label";
import { Link, useLocation, useNavigationType, useSearchParams } from "react-router-dom";
import { ConfirmDialog } from "@core/components/confirm-dialog";
import { DateTime } from "@core/components/date-time";
import { EntityPanel, useEntityPanel } from "@core/components/entity-panel";
import { formatAmount, formatNumber } from "@core/lib/number-format";
import { ExportDocumentsDialog } from "@peppol/components/export-documents-dialog";
import type { ParsedOrUnknownDocumentType } from "@peppol/utils/type-repository/document-types/keys";
import { Checkbox } from "@core/components/ui/checkbox";
import { useTranslation } from "@core/hooks/use-translation";
import { getDocumentTypeLabel } from "@peppol/lib/client/document-type-labels";
import { STORED_DOCUMENT_TYPE_KEYS } from "@peppol/utils/type-repository/document-types/keys";
import { Tabs, TabsList, TabsTrigger } from "@core/components/ui/tabs";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { cn } from "@core/lib/utils";
import { parseCustomDateRange } from "@core/lib/custom-date-range";
import {
  DOCUMENT_STATUSES,
  type DocumentStatus,
  UNKNOWN_OUTCOME_AFTER_MS,
  getDocumentStatus,
  getDocumentStatusLabel,
  getDocumentStatusPixel,
} from "@peppol/lib/client/document-status";
import { type CounterpartyDetails, getDocumentSummary } from "@peppol/lib/client/document-summary";
import { shortenId } from "@core/lib/shorten-id";
import { getValidationListText } from "@peppol/lib/client/validation-status";
import { getDocumentChannelLabel } from "@peppol/components/documents/delivery-recipients";
import type { TransmittedDocumentOutcome, TransmittedDocumentSort } from "@peppol/data/transmitted-documents";
import { DocumentDetailPanel } from "@peppol/components/documents/document-detail-panel";
import { DOCUMENTS_LIST_ID, mergeDocumentPages, removeDocumentsByIds } from "@peppol/lib/client/documents-feed";
import {
  type DataTableVirtualSnapshot,
  getInfiniteListSnapshot,
  useInfiniteListStore,
} from "@core/lib/infinite-list-store";

const FEED_BATCH_SIZE = 50;

const client = rc<TransmittedDocuments>("peppol");
const companiesClient = rc<Companies>("peppol");
const labelsClient = rc<Labels>("v1");

const VIEWS = ["all", "sent", "received", "failed", "unknown", "notSent"] as const;
type View = (typeof VIEWS)[number];
const DATE_RANGES = ["today", "7d", "30d"] as const;
type DateRange = (typeof DATE_RANGES)[number];

type DocumentsQuery = {
  direction?: "incoming" | "outgoing";
  deliveryStatus?: "pending" | "delivered" | "failed";
  deliveryFailed?: "true";
  outcome?: TransmittedDocumentOutcome;
  from?: Date;
  to?: Date;
};

const VALIDATION_FILTERS = ["invalid", "not_supported", "error"] as const;

/** The columns the list sorts on, with the order the server sorts them in. */
const SORTS: Record<string, { asc: TransmittedDocumentSort; desc: TransmittedDocumentSort }> = {
  document: { asc: "number", desc: "-number" },
  counterparty: { asc: "counterparty", desc: "-counterparty" },
  amount: { asc: "amount", desc: "-amount" },
  createdAt: { asc: "createdAt", desc: "-createdAt" },
};
const DEFAULT_SORTING = [{ id: "createdAt", desc: true }];

/**
 * The statuses a document in each view can have, which are the ones the status
 * filter offers there. Sent documents are never "received", and the other
 * views are each a single status already, so they have no status filter.
 */
const VIEW_STATUSES: Record<View, DocumentStatus[]> = {
  all: DOCUMENT_STATUSES,
  sent: DOCUMENT_STATUSES.filter((status) => status !== "received"),
  received: [],
  failed: [],
  unknown: [],
  notSent: [],
};

/** The filters kept in the URL, so a filtered list can be shared and reloaded. */
const URL_FILTERS = ["status", "type", "validation", "companyId", "createdAt", "isUnread", "labelId"];

/** The filters the API takes one value for, so choosing a second value replaces the first. */
const SINGLE_VALUE_FILTERS = ["status", "type", "createdAt", "validation", "isUnread"];

/** The view, search and filters a list of documents was loaded with, the same for the same ones. */
const listFilters = (view: View, search: string, columnFilters: ColumnFiltersState) =>
  JSON.stringify([view, search, columnFilters]);

const UNFILTERED = listFilters("all", "", []);

/** Combines two sets of conditions: both date bounds narrow, the rest of `b` wins. */
function mergeQueries(a: DocumentsQuery, b: DocumentsQuery): DocumentsQuery {
  const later = (x?: Date, y?: Date) => (!x ? y : !y ? x : x > y ? x : y);
  const earlier = (x?: Date, y?: Date) => (!x ? y : !y ? x : x < y ? x : y);
  return { ...a, ...b, from: later(a.from, b.from), to: earlier(a.to, b.to) };
}

function unknownOutcomeBefore() {
  return new Date(Date.now() - UNKNOWN_OUTCOME_AFTER_MS);
}

function viewQuery(view: View): DocumentsQuery {
  switch (view) {
    case "sent":
      return { direction: "outgoing" };
    case "received":
      return { direction: "incoming" };
    case "failed":
      return { deliveryFailed: "true" };
    case "unknown":
      return { outcome: "unknown" };
    case "notSent":
      return { outcome: "notSent" };
    default:
      return {};
  }
}

function statusQuery(status: DocumentStatus | undefined): DocumentsQuery {
  switch (status) {
    case "received":
      return { direction: "incoming" };
    case "delivered":
      return { outcome: "delivered" };
    case "failed":
      return { deliveryFailed: "true" };
    case "sending":
      return { deliveryStatus: "pending", from: unknownOutcomeBefore() };
    case "unknown":
      return { outcome: "unknown" };
    case "notSent":
      return { outcome: "notSent" };
    default:
      return {};
  }
}

/** The days a date filter value covers: a preset or a custom range of days. */
function dateRangeQuery(range: string | undefined): DocumentsQuery {
  const custom = parseCustomDateRange(range);
  if (custom) {
    const to = new Date(custom.to);
    to.setDate(to.getDate() + 1);
    return { from: custom.from, to };
  }
  if (!DATE_RANGES.includes(range as DateRange)) return {};
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  if (range === "7d") from.setDate(from.getDate() - 6);
  if (range === "30d") from.setDate(from.getDate() - 29);
  return { from };
}

export default function Page() {
  return (
    <RequirePermission permission="exchange.documents.read">
      <DocumentsPage />
    </RequirePermission>
  );
}

function DocumentsPage() {
  const { t, language } = useTranslation();
  const {
    columnFilters,
    setColumnFilters,
    columnVisibility,
    setColumnVisibility,
    sortingState,
    onSortingChange,
    updateSearchParams,
  } = useDataTableState({
    tableId: "documents",
    defaultSorting: DEFAULT_SORTING,
    defaultColumnVisibility: {
      labels: false,
      type: false,
      isUnread: false,
      labelId: false,
      validation: false,
      amountExcludingVat: false,
      amountDue: false,
      readAt: false,
      direction: false,
    },
    urlFilters: URL_FILTERS,
    rememberParams: ["view"],
  });
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigationType = useNavigationType();
  const activeTeam = useActiveTeam();
  const hasPermission = usePermissionChecker();
  const canReadCompanies = hasPermission("exchange.companies.read");
  const canReadLabels = hasPermission("exchange.labels.read");
  const canMarkAsRead = hasPermission("exchange.documents.mark_as_read");
  const canDelete = hasPermission("exchange.documents.delete");
  const canRetry = hasPermission("exchange.documents.send");
  const canExport = hasPermission("exchange.documents.export");
  // Taking a label off needs no list to choose from, adding one does.
  const canRemoveLabels = hasPermission("exchange.documents.write");
  const canAddLabels = canRemoveLabels && canReadLabels;
  const view: View = VIEWS.includes(searchParams.get("view") as View) ? (searchParams.get("view") as View) : "all";
  const [counts, setCounts] = useState<Partial<Record<View, { count: number; isCapped: boolean }>>>({});

  const sort = useMemo(() => {
    const [first] = sortingState;
    const order = first ? SORTS[first.id] : undefined;
    return order ? (first.desc ? order.desc : order.asc) : undefined;
  }, [sortingState]);

  const urlQueryKey = useMemo(
    () =>
      JSON.stringify({
        teamId: activeTeam?.id ?? null,
        view,
        sort: sort ?? null,
        columnFilters,
      }),
    [activeTeam?.id, view, sort, columnFilters]
  );

  // Restore the in-memory Zustand snapshot on Back navigation (or breadcrumb return)
  // when the URL query still matches, so the user lands on the exact same row and scroll offset.
  const restoredSnapshotRef = useRef<ReturnType<typeof getInfiniteListSnapshot<TransmittedDocumentWithoutBody>> | undefined>(undefined);
  if (restoredSnapshotRef.current === undefined) {
    const shouldRestore =
      navigationType === "POP" ||
      (location.state as { restoreInfiniteList?: boolean } | null)?.restoreInfiniteList === true;
    const candidate = shouldRestore
      ? getInfiniteListSnapshot<TransmittedDocumentWithoutBody>(DOCUMENTS_LIST_ID)
      : null;
    const matches =
      candidate !== null &&
      candidate.queryKey === JSON.stringify({ urlQueryKey, search: candidate.search ?? "" });
    restoredSnapshotRef.current = matches ? candidate : null;
  }
  const restoredSnapshot = restoredSnapshotRef.current;

  const handleColumnFiltersChange = useCallback((updater: Updater<ColumnFiltersState>) => {
    setColumnFilters((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      return next.map((filter) => {
        const values = filter.value;
        if (!SINGLE_VALUE_FILTERS.includes(filter.id) || !Array.isArray(values) || values.length < 2) return filter;
        const before = (prev.find((entry) => entry.id === filter.id)?.value as unknown[] | undefined) ?? [];
        const added = values.filter((value) => !before.includes(value));
        return { ...filter, value: [added.at(-1) ?? values.at(-1)] };
      });
    });
  }, [setColumnFilters]);

  // A status chosen in another view, or kept from an earlier visit, is dropped
  // when the current view cannot show it, so the filter never names a status
  // the list is not narrowed to.
  useEffect(() => {
    const allowed = VIEW_STATUSES[view];
    const chosen = (columnFilters.find((filter) => filter.id === "status")?.value as DocumentStatus[] | undefined) ?? [];
    const kept = chosen.filter((status) => allowed.includes(status)).slice(-1);
    if (kept.length === chosen.length) return;
    setColumnFilters((prev) =>
      prev.flatMap((filter) => (filter.id !== "status" ? [filter] : kept.length > 0 ? [{ ...filter, value: kept }] : []))
    );
  }, [view, columnFilters, setColumnFilters]);

  const [documents, setDocuments] = useState<TransmittedDocumentWithoutBody[]>(
    () => restoredSnapshot?.items ?? []
  );
  const documentsRef = useRef(documents);
  documentsRef.current = documents;
  const [isLoading, setIsLoading] = useState(() => restoredSnapshot === null);
  const [globalFilter, setGlobalFilter] = useState(() => restoredSnapshot?.search ?? "");
  // The view, search and filters the rows were loaded with: a restored list was
  // loaded with the ones it's restored with.
  const [loadedFilters, setLoadedFilters] = useState(() =>
    restoredSnapshot ? listFilters(view, restoredSnapshot.search ?? "", columnFilters) : UNFILTERED
  );
  // Only part of the documents is loaded, so one opened from a link is often not
  // among them. Without filters, the list has every document, the open one too.
  const linkedDocumentId = searchParams.get("document");
  const filters = useMemo(() => listFilters(view, globalFilter, columnFilters), [view, globalFilter, columnFilters]);
  const panel = useEntityPanel({
    filters: loadedFilters,
    fullPageHref: (id) => `/documents/${id}`,
    param: "document",
    visibleIds: isLoading
      ? null
      : [
          ...documents.map((document) => document.id),
          ...(loadedFilters === UNFILTERED && linkedDocumentId ? [linkedDocumentId] : []),
        ],
  });
  const { openId: openDocumentId, close: closePanel } = panel;

  // A link such as a company's "View documents" opens the list on that one
  // company: `?company=<id>` replaces the other filters, and then makes way
  // for the company filter's own parameter.
  const linkedCompanyId = searchParams.get("company");
  useEffect(() => {
    if (!linkedCompanyId) return;
    setGlobalFilter("");
    // In one step, as two changes of the URL in a row could undo each other
    updateSearchParams((params) => {
      for (const id of URL_FILTERS) params.delete(id);
      params.set("companyId", linkedCompanyId);
      params.delete("company");
      params.delete("view");
      params.delete("page");
    });
  }, [linkedCompanyId, updateSearchParams]);
  const [hasMore, setHasMore] = useState(() => restoredSnapshot?.hasMore ?? false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [totalDocuments, setTotalDocuments] = useState<number | null>(
    () => restoredSnapshot?.totalCount ?? null
  );
  const feedGenerationRef = useRef(0);
  const nextCursorRef = useRef<string | null>(restoredSnapshot?.nextCursor ?? null);
  const virtualSnapshotRef = useRef<DataTableVirtualSnapshot | null>(
    restoredSnapshot?.virtual ?? null
  );
  const initialVirtualSnapshot = restoredSnapshot?.virtual ?? null;
  const skipInitialFetchKeyRef = useRef<string | null>(restoredSnapshot?.queryKey ?? null);
  const isLoadingMoreRef = useRef(false);
  const feedAbortControllerRef = useRef<AbortController | null>(null);
  const [companies, setCompanies] = useState<{ id: string; name: string }[]>([]);
  const [labels, setLabels] = useState<Label[]>([]);
  const isPlayground = useIsPlayground();
  const [isExportDialogOpen, setIsExportDialogOpen] = useState(false);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const lastSelectedDocumentIdRef = useRef<string | null>(null);
  // Whether the open document stands in for a plain click in a file manager,
  // which the next Cmd/Ctrl-click adds to the selection along with its own row
  const isOpenDocumentClickedRef = useRef(false);
  const isShiftClickRef = useRef(false);
  const [isBulkMarkingAsRead, setIsBulkMarkingAsRead] = useState(false);
  const [isBulkExporting, setIsBulkExporting] = useState(false);
  const [isBulkDownloadingPdfs, setIsBulkDownloadingPdfs] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [isBulkDeleteDialogOpen, setIsBulkDeleteDialogOpen] = useState(false);
  const [bulkAssigningLabelId, setBulkAssigningLabelId] = useState<string | null>(null);

  const fetchCompanies = useCallback(async () => {
    if (!activeTeam?.id || !canReadCompanies) {
      setCompanies([]);
      return;
    }

    try {
      const response = await companiesClient[":teamId"]["companies"].$get({
        param: { teamId: activeTeam.id },
        query: {},
      });
      const json = await response.json();

      if (!json.success || !Array.isArray(json.companies)) {
        toast.error(t`Failed to load companies`);
        setCompanies([]);
      } else {
        setCompanies(
          json.companies.map((company: { id: string; name: string }) => ({
            id: company.id,
            name: company.name,
          }))
        );
      }
    } catch (error) {
      toast.error(t`Failed to load companies`);
      setCompanies([]);
    }
  }, [activeTeam?.id, canReadCompanies]);

  // The filters that narrow every tab: the search, the companies, the type, the
  // read status and the labels. A filter only applies with one value chosen, as
  // the API takes one direction or type at a time.
  const baseQuery = useMemo(() => {
    const values = (id: string) => (columnFilters.find((f) => f.id === id)?.value as string[] | undefined) ?? [];
    const single = (id: string) => (values(id).length === 1 ? values(id)[0] : undefined);
    const labelIds = values("labelId");
    return {
      companyId: values("companyId"),
      labelId: labelIds.length > 0 ? labelIds : undefined,
      search: globalFilter || undefined,
      type: single("type") as ParsedOrUnknownDocumentType | undefined,
      isUnread: single("isUnread") as "true" | "false" | undefined,
      validation: single("validation") as (typeof VALIDATION_FILTERS)[number] | undefined,
      excludeAttachments: true,
    };
  }, [columnFilters, globalFilter]);

  const handleSortingChange = useCallback((updater: Updater<SortingState>) => {
    onSortingChange(updater);
  }, [onSortingChange]);

  // The status and date filters as conditions for a view. A status only counts
  // in a view that offers it, which also keeps the counts on the other tabs
  // equal to what opening them shows.
  const filterQuery = useCallback((forView: View) => {
    const single = (id: string) => {
      const values = (columnFilters.find((f) => f.id === id)?.value as string[] | undefined) ?? [];
      return values.length === 1 ? values[0] : undefined;
    };
    const status = single("status") as DocumentStatus | undefined;
    return mergeQueries(
      mergeQueries(
        statusQuery(status && VIEW_STATUSES[forView].includes(status) ? status : undefined),
        dateRangeQuery(single("createdAt"))
      ),
      viewQuery(forView)
    );
  }, [columnFilters]);

  const feedQueryKey = useMemo(
    () => JSON.stringify({ urlQueryKey, search: globalFilter }),
    [urlQueryKey, globalFilter]
  );
  const feedQueryKeyRef = useRef(feedQueryKey);
  feedQueryKeyRef.current = feedQueryKey;

  const handleVirtualSnapshotChange = useCallback((snapshot: DataTableVirtualSnapshot) => {
    virtualSnapshotRef.current = snapshot;
    useInfiniteListStore
      .getState()
      .updateVirtualSnapshot(DOCUMENTS_LIST_ID, feedQueryKeyRef.current, snapshot);
  }, []);

  const deserializeDocuments = useCallback(
    (
      rawDocuments: Array<
        Omit<TransmittedDocumentWithoutBody, "readAt" | "createdAt" | "updatedAt"> & {
          readAt: string | null;
          createdAt: string;
          updatedAt: string;
        }
      >
    ): TransmittedDocumentWithoutBody[] =>
      rawDocuments.map((doc) => ({
        ...doc,
        readAt: doc.readAt ? new Date(doc.readAt) : null,
        createdAt: new Date(doc.createdAt),
        updatedAt: new Date(doc.updatedAt),
        labels: doc.labels || [],
      })),
    []
  );

  const fetchInitialDocuments = useCallback(async () => {
    feedAbortControllerRef.current?.abort();
    const generation = ++feedGenerationRef.current;
    nextCursorRef.current = null;
    isLoadingMoreRef.current = false;
    setIsLoadingMore(false);
    setLoadMoreError(null);
    setHasMore(false);

    if (!activeTeam?.id) {
      setDocuments([]);
      setTotalDocuments(null);
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();
    feedAbortControllerRef.current = controller;

    try {
      const response = await client[":teamId"]["documents"]["feed"].$get(
        {
          param: { teamId: activeTeam.id },
          query: {
            ...baseQuery,
            ...filterQuery(view),
            sort,
            limit: FEED_BATCH_SIZE,
          },
        },
        { init: { signal: controller.signal } }
      );
      const json = await response.json();
      if (generation !== feedGenerationRef.current) return;

      if (!json.success) {
        console.error("Invalid API response format:", json);
        toast.error(t`Failed to load documents`);
        setDocuments([]);
        setTotalDocuments(null);
        nextCursorRef.current = null;
        setHasMore(false);
      } else {
        setDocuments(mergeDocumentPages([], deserializeDocuments(json.documents)));
        nextCursorRef.current = json.nextCursor;
        setHasMore(json.hasMore);
        // Past the cap the total is only a lower bound, so the list shows how
        // many it loaded instead of "50 of 10,000"; the tab says "10,000+".
        setTotalDocuments(json.isTotalCapped ? null : json.total);
      }
    } catch (error) {
      if (controller.signal.aborted || generation !== feedGenerationRef.current) return;
      console.error("Error fetching documents:", error);
      toast.error(t`Failed to load documents`);
      setDocuments([]);
      setTotalDocuments(null);
      nextCursorRef.current = null;
      setHasMore(false);
    } finally {
      if (generation === feedGenerationRef.current) {
        setLoadedFilters(filters);
        setIsLoading(false);
      }
    }
  }, [activeTeam?.id, baseQuery, filterQuery, filters, view, sort, t, deserializeDocuments]);

  const handleLoadMore = useCallback(async () => {
    if (
      !activeTeam?.id ||
      !hasMore ||
      isLoadingMoreRef.current ||
      !nextCursorRef.current
    ) {
      return;
    }

    const generation = feedGenerationRef.current;
    const cursor = nextCursorRef.current;
    const controller = new AbortController();
    feedAbortControllerRef.current = controller;

    isLoadingMoreRef.current = true;
    setIsLoadingMore(true);
    setLoadMoreError(null);

    try {
      const response = await client[":teamId"]["documents"]["feed"].$get(
        {
          param: { teamId: activeTeam.id },
          query: {
            ...baseQuery,
            ...filterQuery(view),
            sort,
            limit: FEED_BATCH_SIZE,
            cursor,
          },
        },
        { init: { signal: controller.signal } }
      );
      const json = await response.json();
      if (generation !== feedGenerationRef.current) return;

      if (!json.success) {
        console.error("Invalid API response format:", json);
        setLoadMoreError(t`Failed to load more documents`);
      } else {
        const incoming = deserializeDocuments(json.documents);
        setDocuments((prev) => mergeDocumentPages(prev, incoming));
        nextCursorRef.current = json.nextCursor;
        setHasMore(json.hasMore);
      }
    } catch (error) {
      if (controller.signal.aborted || generation !== feedGenerationRef.current) return;
      console.error("Error fetching more documents:", error);
      setLoadMoreError(t`Failed to load more documents`);
    } finally {
      if (generation === feedGenerationRef.current) {
        isLoadingMoreRef.current = false;
        setIsLoadingMore(false);
      }
    }
  }, [activeTeam?.id, hasMore, baseQuery, filterQuery, view, sort, t, deserializeDocuments]);

  useEffect(() => {
    return () => {
      feedAbortControllerRef.current?.abort();
    };
  }, []);

  const fetchCounts = useCallback(async () => {
    if (!activeTeam?.id) return;
    try {
      const results = await Promise.all(
        VIEWS.map(async (countedView) => {
          const { excludeAttachments: _, ...countQuery } = baseQuery;
          const response = await client[":teamId"]["documents"]["count"].$get({
            param: { teamId: activeTeam.id },
            query: {
              ...countQuery,
              ...filterQuery(countedView),
            },
          });
          const json = await response.json();
          return [
            countedView,
            json.success ? { count: json.count, isCapped: json.isCapped } : undefined,
          ] as const;
        })
      );
      setCounts(Object.fromEntries(results));
    } catch {
      setCounts({});
    }
  }, [activeTeam?.id, baseQuery, filterQuery]);

  const fetchLabels = useCallback(async () => {
    if (!activeTeam?.id || !canReadLabels) {
      setLabels([]);
      return;
    }

    try {
      const response = await labelsClient[":teamId"]["labels"].$get({
        param: { teamId: activeTeam.id },
      });
      const json = await response.json();

      if (!json.success || !Array.isArray(json.labels)) {
        toast.error(t`Failed to load labels`);
        setLabels([]);
      } else {
        setLabels(json.labels);
      }
    } catch (error) {
      console.error("Error fetching labels:", error);
      toast.error(t`Failed to load labels`);
      setLabels([]);
    }
  }, [activeTeam?.id, canReadLabels]);

  useEffect(() => {
    fetchCompanies();
  }, [fetchCompanies]);

  useEffect(() => {
    fetchLabels();
  }, [fetchLabels]);

  useEffect(() => {
    if (skipInitialFetchKeyRef.current === feedQueryKey) {
      skipInitialFetchKeyRef.current = null;
      return;
    }
    skipInitialFetchKeyRef.current = null;
    virtualSnapshotRef.current = null;
    fetchInitialDocuments();
  }, [fetchInitialDocuments, feedQueryKey]);

  useEffect(() => {
    if (isLoading || !activeTeam?.id) return;
    useInfiniteListStore.getState().saveSnapshot(DOCUMENTS_LIST_ID, {
      queryKey: feedQueryKey,
      items: documents,
      nextCursor: nextCursorRef.current,
      hasMore,
      totalCount: totalDocuments,
      virtual: virtualSnapshotRef.current,
      search: globalFilter,
    });
  }, [isLoading, activeTeam?.id, feedQueryKey, documents, hasMore, totalDocuments, globalFilter]);

  useEffect(() => {
    fetchCounts();
  }, [fetchCounts]);

  // In a playground, every document of the team regardless of the filters,
  // so "Delete all" is only offered when there is something to delete.
  const [playgroundTotal, setPlaygroundTotal] = useState<number | null>(null);
  const fetchPlaygroundTotal = useCallback(async () => {
    if (!activeTeam?.id || !isPlayground) {
      setPlaygroundTotal(null);
      return;
    }
    try {
      const response = await client[":teamId"]["documents"].$get({
        param: { teamId: activeTeam.id },
        query: { page: 1, limit: 1, excludeAttachments: true },
      });
      const json = await response.json();
      setPlaygroundTotal(json.success ? json.pagination.total : null);
    } catch {
      setPlaygroundTotal(null);
    }
  }, [activeTeam?.id, isPlayground]);

  useEffect(() => {
    fetchPlaygroundTotal();
  }, [fetchPlaygroundTotal]);

  const refreshCounts = useCallback(() => {
    fetchCounts();
    fetchPlaygroundTotal();
  }, [fetchCounts, fetchPlaygroundTotal]);

  // After a retry the document has one more delivery and may stand differently: it
  // is read again, and the counts follow it.
  const reloadDocument = useCallback(
    async (documentId: string) => {
      if (!activeTeam?.id) return;
      try {
        const response = await client[":teamId"]["documents"][":documentId"].$get({
          param: { teamId: activeTeam.id, documentId },
        });
        const json = (await response.json()) as any;
        if (!json.success) return;
        const [fresh] = deserializeDocuments([json.document]);
        if (!fresh) return;
        setDocuments((prev) =>
          prev.map((doc) => (doc.id === documentId ? { ...doc, ...fresh, labels: doc.labels } : doc))
        );
        refreshCounts();
      } catch (error) {
        console.error("Failed to reload document:", error);
      }
    },
    [activeTeam?.id, deserializeDocuments, refreshCounts]
  );

  const removeLoadedDocuments = useCallback((ids: readonly string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const { removedCount } = removeDocumentsByIds(documentsRef.current, idSet);
    setDocuments((prev) => removeDocumentsByIds(prev, idSet).documents);
    if (removedCount > 0) {
      setTotalDocuments((prev) => (prev === null ? null : Math.max(0, prev - removedCount)));
    }
  }, []);

  useEffect(() => {
    const visibleDocumentIds = new Set(documents.map((document) => document.id));

    if (
      lastSelectedDocumentIdRef.current &&
      !visibleDocumentIds.has(lastSelectedDocumentIdRef.current)
    ) {
      lastSelectedDocumentIdRef.current = null;
    }

    setRowSelection((prev) => {
      const next = Object.fromEntries(
        Object.entries(prev).filter(
          ([documentId, isSelected]) => isSelected && visibleDocumentIds.has(documentId)
        )
      );

      return Object.keys(next).length === Object.keys(prev).length ? prev : next;
    });
  }, [documents]);

  // Opening a document, by a click or with the keyboard, makes it where a
  // Shift-click range starts, as a click does in a file manager. Opening it
  // does not select it, so the bulk actions stay out of the way.
  useEffect(() => {
    if (!openDocumentId) return;
    lastSelectedDocumentIdRef.current = openDocumentId;
    isOpenDocumentClickedRef.current = true;
  }, [openDocumentId]);

  const handleRowSelectionChange = useCallback((
    documentId: string,
    visibleDocumentIds: string[],
    isSelected: boolean
  ) => {
    const lastSelectedDocumentId = lastSelectedDocumentIdRef.current ?? openDocumentId;
    const startIndex = lastSelectedDocumentId
      ? visibleDocumentIds.indexOf(lastSelectedDocumentId)
      : -1;
    const endIndex = visibleDocumentIds.indexOf(documentId);
    const shouldSelectRange =
      isShiftClickRef.current && startIndex !== -1 && endIndex !== -1;

    setRowSelection((prev) => {
      const next = { ...prev };
      const documentIds = shouldSelectRange
        ? visibleDocumentIds.slice(
            Math.min(startIndex, endIndex),
            Math.max(startIndex, endIndex) + 1
          )
        : [documentId];

      for (const id of documentIds) {
        if (isSelected) {
          next[id] = true;
        } else {
          delete next[id];
        }
      }

      return next;
    });

    lastSelectedDocumentIdRef.current = documentId;
    isOpenDocumentClickedRef.current = false;
    isShiftClickRef.current = false;
  }, [openDocumentId]);

  const selectedDocumentIds = useMemo(
    () =>
      Object.entries(rowSelection)
        .filter(([, isSelected]) => isSelected)
        .map(([documentId]) => documentId),
    [rowSelection]
  );

  // A row clicked with Cmd or Ctrl is added to or taken out of the selection,
  // and one clicked with Shift adds the rows between it and the row chosen
  // last, as in a file manager. A plain click still opens the document, and
  // counts as the first click: the first Cmd/Ctrl-click after it selects the
  // open document too.
  const handleRowSelectionClick = useCallback((documentId: string, event: MouseEvent) => {
    const isSelected = event.shiftKey || !rowSelection[documentId];
    if (
      !event.shiftKey &&
      isSelected &&
      isOpenDocumentClickedRef.current &&
      openDocumentId &&
      openDocumentId !== documentId
    ) {
      setRowSelection((prev) => ({ ...prev, [openDocumentId]: true }));
    }
    isShiftClickRef.current = event.shiftKey;
    handleRowSelectionChange(documentId, documents.map((document) => document.id), isSelected);
  }, [documents, rowSelection, openDocumentId, handleRowSelectionChange]);

  // Escape clears the selection. It goes first, ahead of the side panel, so a
  // second Escape then closes the panel. A field, dialog or open menu keeps
  // its own Escape.
  const clearSelection = useCallback(() => {
    setRowSelection({});
    lastSelectedDocumentIdRef.current = null;
    // The open document is then where the next Shift- or Cmd/Ctrl-click starts
    isOpenDocumentClickedRef.current = true;
  }, []);
  const hasSelection = selectedDocumentIds.length > 0;
  useEffect(() => {
    if (!hasSelection) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (isTypingTarget(event.target) || isDialogOpen()) return;
      if (document.querySelector('[role="menu"], [role="listbox"]')) return;
      event.preventDefault();
      clearSelection();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [hasSelection, clearSelection]);

  // The menu acts on the selection, so a right click on a row outside it
  // selects that row alone first, as in a file manager. Anywhere else in the
  // table, such as the header, opens no menu.
  const [isContextMenuOpen, setIsContextMenuOpen] = useState(false);
  const handleContextMenuOpenChange = useCallback((open: boolean, details: { event?: Event }) => {
    if (!open) {
      setIsContextMenuOpen(false);
      return;
    }
    const target = details.event?.target;
    const documentId = target instanceof Element
      ? target.closest<HTMLElement>("[data-document-id]")?.dataset.documentId
      : undefined;
    if (!documentId) return;
    if (!rowSelection[documentId]) {
      setRowSelection({ [documentId]: true });
      lastSelectedDocumentIdRef.current = documentId;
      isOpenDocumentClickedRef.current = false;
    }
    setIsContextMenuOpen(true);
  }, [rowSelection]);

  const companiesById = useMemo(
    () => new Map(companies.map((company) => [company.id, company.name])),
    [companies]
  );

  const downloadResponseBlob = useCallback(async (response: Pick<Response, "blob" | "headers" | "json" | "ok">, fallbackFilename: string) => {
    if (!response.ok) {
      const json = await response.json() as { errors?: { [key: string]: string[] | undefined } };
      throw new Error(json.errors ? stringifyActionFailure(json.errors) : t`Request failed`);
    }

    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download =
      response.headers
        .get("Content-Disposition")
        ?.split("filename=")[1]
        ?.replaceAll('"', "") || fallbackFilename;

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  }, [t]);

  // Throws when the document is not deleted, so the confirmation shows why.
  const handleDeleteDocument = useCallback(async (id: string) => {
    if (!activeTeam?.id) throw new Error(t`No active team selected`);
    const response = await client[":teamId"]["documents"][":documentId"]
      .$delete({ param: { teamId: activeTeam.id, documentId: id } })
      .catch((error) => {
        console.error("Error deleting document:", error);
        throw new Error(t`Failed to delete document`);
      });
    const json = await response.json();
    if (!json.success) {
      throw new Error(stringifyActionFailure(json.errors));
    }
    toast.success(t`Document deleted successfully`);
    removeLoadedDocuments([id]);
    refreshCounts();
  }, [activeTeam?.id, removeLoadedDocuments, refreshCounts, t]);

  // Throws when the documents are not deleted, so the confirmation shows why.
  const handleDeleteAllDocuments = useCallback(async () => {
    if (!activeTeam?.id) throw new Error(t`No active team selected`);
    if (!isPlayground) return false;
    const response = await client[":teamId"]["documents"]["all"]
      .$delete({ param: { teamId: activeTeam.id } })
      .catch((error) => {
        console.error("Error deleting all documents:", error);
        throw new Error(t`Failed to delete all documents`);
      });
    const json = await response.json();
    if (!json.success) {
      throw new Error(stringifyActionFailure(json.errors));
    }
    toast.success(t`All documents deleted successfully`);
    closePanel({ force: true });
    feedAbortControllerRef.current?.abort();
    feedGenerationRef.current += 1;
    nextCursorRef.current = null;
    isLoadingMoreRef.current = false;
    setIsLoadingMore(false);
    setHasMore(false);
    setLoadMoreError(null);
    setDocuments([]);
    setTotalDocuments(0);
    refreshCounts();
  }, [activeTeam?.id, isPlayground, refreshCounts, t, closePanel]);

  const handleToggleMarkAsRead = useCallback(async (id: string, currentReadAt: Date | null) => {
    if (!activeTeam?.id) return;

    const isRead = currentReadAt !== null;
    const newReadStatus = !isRead;

    setDocuments((prev) =>
      prev.map((doc) =>
        doc.id === id
          ? {
              ...doc,
              readAt: newReadStatus ? new Date() : null,
            }
          : doc
      )
    );

    try {
      const response = await client[":teamId"]["documents"][":documentId"]["markAsRead"].$post({
        param: {
          teamId: activeTeam.id,
          documentId: id,
        },
        json: {
          read: newReadStatus,
        },
      });
      const json = await response.json();
      if (!json.success) {
        throw new Error(stringifyActionFailure(json.errors));
      }
      toast.success(newReadStatus ? t`Document marked as read` : t`Document marked as unread`);
      const leavesReadFilter =
        (baseQuery.isUnread === "true" && newReadStatus) ||
        (baseQuery.isUnread === "false" && !newReadStatus);
      if (leavesReadFilter) {
        removeLoadedDocuments([id]);
      }
      refreshCounts();
    } catch (error) {
      setDocuments((prev) =>
        prev.map((doc) =>
          doc.id === id
            ? {
                ...doc,
                readAt: currentReadAt,
              }
            : doc
        )
      );
      toast.error(t`Failed to update document read status`);
    }
  }, [activeTeam?.id, baseQuery.isUnread, removeLoadedDocuments, refreshCounts, t]);

  const handleDownloadDocument = useCallback(async (id: string) => {
    if (!activeTeam?.id) return;

    try {
      const response = await client[":teamId"]["documents"][":documentId"]["downloadPackage"].$get({
        param: {
          teamId: activeTeam.id,
          documentId: id,
        },
        query: {
          generatePdf: "always",
        },
      });
      await downloadResponseBlob(response, `${id}.zip`);

      toast.success(t`Document downloaded successfully`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t`Failed to download document`);
    }
  }, [activeTeam?.id, downloadResponseBlob, t]);

  const handleAssignLabel = useCallback(async (documentId: string, labelId: string) => {
    if (!activeTeam?.id) return;

    const document = documents.find((d) => d.id === documentId);
    if (!document) return;

    const label = labels.find((l) => l.id === labelId);
    if (!label) return;

    const isAlreadyAssigned = document.labels?.some((l) => l.id === labelId);
    if (isAlreadyAssigned) return;

    setDocuments((prev) =>
      prev.map((doc) =>
        doc.id === documentId
          ? {
            ...doc,
            labels: [
              ...(doc.labels || []), label
            ]
          }
          : doc
      )
    );

    try {
      const response = await client[":teamId"]["documents"][":documentId"]["labels"][":labelId"].$post({
        param: {
          teamId: activeTeam.id,
          documentId,
          labelId,
        },
      });
      const json = await response.json();
      if (!json.success) {
        throw new Error(stringifyActionFailure(json.errors));
      }
    } catch (error) {
      setDocuments((prev) =>
        prev.map((doc) =>
          doc.id === documentId
            ? { ...doc, labels: doc.labels?.filter((l) => l.id !== labelId) || [] }
            : doc
        )
      );
      toast.error(t`Failed to assign label`);
    }
  }, [activeTeam?.id, documents, labels, t]);

  const handleUnassignLabel = useCallback(async (documentId: string, labelId: string) => {
    if (!activeTeam?.id) return;

    const document = documents.find((d) => d.id === documentId);
    if (!document) return;

    const isAssigned = document.labels?.some((l) => l.id === labelId);
    if (!isAssigned) return;

    setDocuments((prev) =>
      prev.map((doc) =>
        doc.id === documentId
          ? { ...doc, labels: doc.labels?.filter((l) => l.id !== labelId) || [] }
          : doc
      )
    );

    try {
      const response = await client[":teamId"]["documents"][":documentId"]["labels"][":labelId"].$delete({
        param: {
          teamId: activeTeam.id,
          documentId,
          labelId,
        },
      });
      const json = await response.json();
      if (!json.success) {
        throw new Error(stringifyActionFailure(json.errors));
      }
      if (baseQuery.labelId && baseQuery.labelId.length > 0) {
        const remainingLabels = (document.labels || []).filter((l) => l.id !== labelId);
        const stillMatchesLabelFilter = remainingLabels.some((l) => baseQuery.labelId!.includes(l.id));
        if (!stillMatchesLabelFilter) {
          removeLoadedDocuments([documentId]);
        }
        refreshCounts();
      }
    } catch (error) {
      const label = labels.find((l) => l.id === labelId);
      if (label) {
        setDocuments((prev) =>
          prev.map((doc) =>
            doc.id === documentId
              ? {
                ...doc,
                labels: [
                  ...(doc.labels || []),
                  label
                ]
              }
              : doc
          )
        );
      }
      toast.error(t`Failed to unassign label`);
    }
  }, [activeTeam?.id, baseQuery.labelId, documents, labels, removeLoadedDocuments, refreshCounts, t]);

  const handleBulkMarkAsRead = useCallback(async (read: boolean) => {
    if (!activeTeam?.id || selectedDocumentIds.length === 0) return;

    const previousReadAtById = new Map(
      documents
        .filter((document) => selectedDocumentIds.includes(document.id))
        .map((document) => [document.id, document.readAt] as const)
    );

    setIsBulkMarkingAsRead(true);
    setDocuments((prev) =>
      prev.map((document) =>
        selectedDocumentIds.includes(document.id)
          ? {
              ...document,
              readAt: read ? document.readAt ?? new Date() : null,
            }
          : document
      )
    );

    try {
      const response = await client[":teamId"]["documents"]["bulk-mark-as-read"].$post({
        param: { teamId: activeTeam.id },
        json: {
          documentIds: selectedDocumentIds,
          read,
        },
      });
      const json = await response.json();

      if (!json.success) {
        throw new Error(stringifyActionFailure(json.errors));
      }

      if (read) {
        toast.success(
          selectedDocumentIds.length === 1
            ? t`1 document marked as read`
            : t`${selectedDocumentIds.length} documents marked as read`,
        );
      } else {
        toast.success(
          selectedDocumentIds.length === 1
            ? t`1 document marked as unread`
            : t`${selectedDocumentIds.length} documents marked as unread`,
        );
      }
      const leavesReadFilter =
        (baseQuery.isUnread === "true" && read) ||
        (baseQuery.isUnread === "false" && !read);
      if (leavesReadFilter) {
        removeLoadedDocuments(selectedDocumentIds);
      }
      refreshCounts();
    } catch (error) {
      setDocuments((prev) =>
        prev.map((document) =>
          previousReadAtById.has(document.id)
            ? {
                ...document,
                readAt: previousReadAtById.get(document.id) ?? null,
              }
            : document
        )
      );
      toast.error(
        error instanceof Error
          ? error.message
          : read
            ? t`Failed to mark documents as read`
            : t`Failed to mark documents as unread`,
      );
    } finally {
      setIsBulkMarkingAsRead(false);
    }
  }, [activeTeam?.id, baseQuery.isUnread, documents, selectedDocumentIds, removeLoadedDocuments, refreshCounts, t]);

  const handleBulkAssignLabel = useCallback(async (labelId: string) => {
    if (!activeTeam?.id || selectedDocumentIds.length === 0) return;

    const label = labels.find((entry) => entry.id === labelId);

    if (!label) {
      toast.error(t`Label not found`);
      return;
    }

    const previousLabelsById = new Map(
      documents
        .filter((document) => selectedDocumentIds.includes(document.id))
        .map((document) => [document.id, document.labels || []] as const)
    );

    setBulkAssigningLabelId(labelId);
    setDocuments((prev) =>
      prev.map((document) => {
        if (!selectedDocumentIds.includes(document.id)) {
          return document;
        }

        const hasLabel = document.labels?.some((existingLabel) => existingLabel.id === labelId);

        if (hasLabel) {
          return document;
        }

        return {
          ...document,
          labels: [...(document.labels || []), label],
        };
      })
    );

    try {
      const response = await client[":teamId"]["documents"]["bulk-assign-label"][":labelId"].$post({
        param: {
          teamId: activeTeam.id,
          labelId,
        },
        json: {
          documentIds: selectedDocumentIds,
        },
      });
      const json = await response.json();

      if (!json.success) {
        throw new Error(stringifyActionFailure(json.errors));
      }

      toast.success(
        selectedDocumentIds.length === 1
          ? t`Label added to 1 document`
          : t`Label added to ${selectedDocumentIds.length} documents`,
      );
      refreshCounts();
    } catch (error) {
      setDocuments((prev) =>
        prev.map((document) =>
          previousLabelsById.has(document.id)
            ? {
                ...document,
                labels: previousLabelsById.get(document.id) || [],
              }
            : document
        )
      );
      toast.error(error instanceof Error ? error.message : t`Failed to assign label`);
    } finally {
      setBulkAssigningLabelId(null);
    }
  }, [activeTeam?.id, documents, labels, selectedDocumentIds, refreshCounts, t]);

  // One download per document rather than a zip of them all, so each PDF lands as it is. The first
  // browser download that a click didn't start directly may ask whether the site can download several files.
  const handleBulkDownloadPdfs = useCallback(async () => {
    if (!activeTeam?.id || selectedDocumentIds.length === 0) return;

    setIsBulkDownloadingPdfs(true);
    const errors: string[] = [];

    try {
      // One after the other, so a large selection doesn't render many PDFs at once
      for (const documentId of selectedDocumentIds) {
        try {
          const response = await client[":teamId"]["documents"][":documentId"]["downloadPdf"].$get({
            param: { teamId: activeTeam.id, documentId },
          });
          await downloadResponseBlob(response, `${documentId}.pdf`);
        } catch (error) {
          errors.push(error instanceof Error ? error.message : t`Failed to download PDF`);
        }
      }
    } finally {
      setIsBulkDownloadingPdfs(false);
    }

    if (errors.length === 0) return;
    if (selectedDocumentIds.length === 1) {
      toast.error(errors[0]);
    } else {
      toast.error(t`${errors.length} of ${selectedDocumentIds.length} PDFs could not be downloaded`);
    }
  }, [activeTeam?.id, selectedDocumentIds, downloadResponseBlob, t]);

  const handleBulkExport = useCallback(async (outputType: "flat" | "nested") => {
    if (!activeTeam?.id || selectedDocumentIds.length === 0) return;

    setIsBulkExporting(true);

    try {
      const response = await client[":teamId"]["documents"]["bulk-export"].$post({
        param: { teamId: activeTeam.id },
        json: {
          documentIds: selectedDocumentIds,
          outputType,
          generatePdf: "never",
        },
      });

      await downloadResponseBlob(response, "documents-selection.zip");
      toast.success(t`Documents exported successfully`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t`Failed to export documents`);
    } finally {
      setIsBulkExporting(false);
    }
  }, [activeTeam?.id, selectedDocumentIds, downloadResponseBlob, t]);

  const handleCopyDocumentIds = useCallback(async () => {
    const ids = documents.filter((document) => rowSelection[document.id]).map((document) => document.id);
    if (ids.length === 0) return;

    try {
      await navigator.clipboard.writeText(ids.join("\n"));
      toast.success(
        ids.length === 1
          ? t`Document ID copied to clipboard`
          : t`${ids.length} document IDs copied to clipboard`,
      );
    } catch {
      toast.error(t`Failed to copy document IDs`);
    }
  }, [documents, rowSelection, t]);

  const handleBulkDelete = useCallback(async () => {
    if (!activeTeam?.id || selectedDocumentIds.length === 0) return;

    setIsBulkDeleting(true);

    try {
      const response = await client[":teamId"]["documents"]["bulk-delete"].$delete({
        param: { teamId: activeTeam.id },
        json: {
          documentIds: selectedDocumentIds,
        },
      });
      const json = await response.json();

      if (!json.success) {
        throw new Error(stringifyActionFailure(json.errors));
      }

      toast.success(
        selectedDocumentIds.length === 1
          ? t`1 document deleted successfully`
          : t`${selectedDocumentIds.length} documents deleted successfully`,
      );
      if (openDocumentId && selectedDocumentIds.includes(openDocumentId)) closePanel({ force: true });
      removeLoadedDocuments(selectedDocumentIds);
      refreshCounts();
    } catch (error) {
      console.error("Error deleting documents:", error);
      throw error instanceof Error ? error : new Error(t`Failed to delete documents`);
    } finally {
      setIsBulkDeleting(false);
    }
  }, [activeTeam?.id, selectedDocumentIds, removeLoadedDocuments, refreshCounts, t, openDocumentId, closePanel]);

  const returnHref = `${location.pathname}${location.search}`;
  const columns = useMemo<ColumnDef<TransmittedDocumentWithoutBody>[]>(() => [
    {
      id: "select",
      header: ({ table }) => (
        <Checkbox
          checked={table.getIsAllRowsSelected()}
          indeterminate={
            table.getIsSomeRowsSelected() && !table.getIsAllRowsSelected()
          }
          onCheckedChange={(value) => table.toggleAllRowsSelected(!!value)}
          aria-label={t`Select all rows`}
        />
      ),
      cell: ({ row, table }) => (
        <Checkbox
          checked={row.getIsSelected()}
          onClickCapture={(event) => {
            isShiftClickRef.current = event.shiftKey;
          }}
          onCheckedChange={(value) => handleRowSelectionChange(
            row.id,
            table.getRowModel().rows.map((visibleRow) => visibleRow.id),
            !!value
          )}
          aria-label={t`Select row`}
        />
      ),
      enableSorting: false,
      enableHiding: false,
      enableGlobalFilter: false,
      size: 36,
    },
    {
      id: "status",
      accessorFn: (row) => getDocumentStatus(row),
      header: t`Status`,
      meta: { label: t`Status` },
      cell: ({ row }) => {
        const status = getDocumentStatus(row.original);
        return (
          <StatusLabel {...getDocumentStatusPixel(status)} className="text-sm font-normal whitespace-nowrap">
            {getDocumentStatusLabel(t, status)}
          </StatusLabel>
        );
      },
      enableHiding: false,
      size: 130,
    },
    {
      id: "document",
      accessorFn: (row) => getDocumentSummary(row).number,
      header: ({ column }) => <ColumnHeader column={column} title={t`Document`} />,
      meta: { label: t`Document` },
      cell: ({ row }) => {
        const summary = getDocumentSummary(row.original);
        const outgoing = row.original.direction === "outgoing";
        const validation = getValidationListText(t, row.original.validation);
        return (
          <div className="flex max-w-full min-w-0 flex-col items-start">
            <Link
              to={`/documents/${row.original.id}`}
              state={{ from: returnHref }}
              className="max-w-full truncate rounded-sm font-mono text-sm outline-none hover:underline hover:underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
              title={summary.number ? undefined : row.original.id}
            >
              {summary.number ?? shortenId(row.original.id)}
            </Link>
            <span className="max-w-full truncate text-xs text-muted-foreground">
              <span aria-hidden="true">{outgoing ? "↗" : "↙"}</span>
              <span className="sr-only">{outgoing ? t`Sent` : t`Received`}</span>{" "}
              {getDocumentTypeLabel(t, row.original.type)}
              {row.original.reporting && <> · {t`E-reporting`}</>}
              {validation && (
                <>
                  {" · "}
                  <span className={cn(row.original.validation?.result === "invalid" && "text-warning-foreground")}>
                    {validation}
                  </span>
                </>
              )}
            </span>
          </div>
        );
      },
      enableHiding: false,
    },
    {
      id: "counterparty",
      accessorFn: (row) => getDocumentSummary(row).counterpartyName,
      header: ({ column }) => <ColumnHeader column={column} title={t`Counterparty`} />,
      meta: { label: t`Counterparty` },
      cell: ({ row }) => {
        const summary = getDocumentSummary(row.original);
        const unread = row.original.direction === "incoming" && row.original.readAt === null;
        return (
          <div className="flex max-w-44 min-w-0 flex-col">
            <HoverCard>
              <HoverCardTrigger
                render={<span />}
                className={cn(
                  "block truncate decoration-muted-foreground/60 decoration-dotted underline-offset-4 hover:underline",
                  unread && "font-semibold"
                )}
              >
                {summary.counterpartyName ?? summary.counterpartyAddress ?? "—"}
              </HoverCardTrigger>
              <HoverCardContent onClick={(event) => event.stopPropagation()}>
                <CounterpartyCard
                  counterparty={summary.counterparty}
                  onShowDocuments={(search) => {
                    setGlobalFilter(search);
                  }}
                />
              </HoverCardContent>
            </HoverCard>
            {summary.counterpartyName && summary.counterpartyAddress && (
              <span className="truncate font-mono text-xs text-muted-foreground">
                {summary.counterpartyAddress}
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: "channel",
      header: t`Channel`,
      meta: { label: t`Channel` },
      cell: ({ row }) => (
        <div className="truncate text-muted-foreground">
          {getDocumentChannelLabel(row.original, t) ?? "—"}
        </div>
      ),
    },
    {
      id: "companyId",
      accessorKey: "companyId",
      header: t`Company`,
      meta: { label: t`Company` },
      cell: ({ row }) => (
        <div className="max-w-36 truncate text-muted-foreground">{companiesById.get(row.original.companyId) ?? row.original.companyId}</div>
      ),
    },
    {
      id: "direction",
      header: t`Direction`,
      meta: { label: t`Direction` },
      cell: ({ row }) => (
        <div className="whitespace-nowrap text-muted-foreground">
          {row.original.direction === "outgoing" ? t`Sent` : t`Received`}
        </div>
      ),
    },
    {
      id: "documentId",
      header: t`Document ID`,
      meta: { label: t`Document ID` },
      cell: ({ row }) => (
        <CopyIdCell
          value={row.original.id}
          label={t`Copy document ID`}
          message={t`Document ID copied to clipboard`}
        />
      ),
    },
    {
      id: "amountExcludingVat",
      header: () => <div className="text-right">{t`Excl. VAT`}</div>,
      meta: { label: t`Excl. VAT` },
      cell: ({ row }) => {
        const summary = getDocumentSummary(row.original);
        return (
          <div className="text-right whitespace-nowrap text-muted-foreground">
            {summary.amountExcludingVat !== null ? formatAmount(summary.amountExcludingVat, summary.currency, language) : "—"}
          </div>
        );
      },
    },
    {
      id: "amount",
      accessorFn: (row) => getDocumentSummary(row).amount,
      header: ({ column }) => (
        <ColumnHeader column={column} title={t`Amount`} className="justify-end [&>*]:mr-[-0.75rem] [&>*]:ml-0" />
      ),
      meta: { label: t`Amount` },
      cell: ({ row }) => {
        const summary = getDocumentSummary(row.original);
        return (
          <div className="text-right whitespace-nowrap">
            {summary.amount !== null ? formatAmount(summary.amount, summary.currency, language) : "—"}
          </div>
        );
      },
    },
    {
      id: "amountDue",
      header: () => <div className="text-right">{t`Amount due`}</div>,
      meta: { label: t`Amount due` },
      cell: ({ row }) => {
        const summary = getDocumentSummary(row.original);
        return (
          <div className="text-right whitespace-nowrap text-muted-foreground">
            {summary.amountDue !== null ? formatAmount(summary.amountDue, summary.currency, language) : "—"}
          </div>
        );
      },
    },
    {
      id: "readAt",
      header: () => <div className="text-right">{t`Read at`}</div>,
      meta: { label: t`Read at` },
      cell: ({ row }) =>
        row.original.readAt ? (
          <DateTime
            value={row.original.readAt}
            format="compact"
            className="block text-right text-sm whitespace-nowrap text-muted-foreground"
          />
        ) : (
          <div className="text-right text-muted-foreground">—</div>
        ),
    },
    {
      id: "createdAt",
      accessorKey: "createdAt",
      header: ({ column }) => (
        <ColumnHeader column={column} title={t`Date`} className="justify-end [&>*]:mr-[-0.75rem] [&>*]:ml-0" />
      ),
      meta: { label: t`Date` },
      cell: ({ row }) => (
        <DateTime
          value={row.original.createdAt}
          format="compact"
          className="block text-right text-sm whitespace-nowrap text-muted-foreground"
        />
      ),
      size: 64,
    },
    {
      accessorKey: "labels",
      header: t`Labels`,
      meta: { label: t`Labels` },
      cell: ({ row }) => {
        const documentLabels = row.original.labels || [];
        const documentId = row.original.id;

        return (
          <div className="flex items-center gap-1.5 flex-wrap">
            {documentLabels.map((label) => (
              <LabelBadge
                key={label.id}
                name={label.name}
                colorHex={label.colorHex}
                onRemove={canRemoveLabels ? () => handleUnassignLabel(documentId, label.id) : undefined}
              />
            ))}
            {canAddLabels && (
              <DocumentLabelPicker
                labels={labels}
                assignedLabels={documentLabels}
                onAssign={(label) => handleAssignLabel(documentId, label.id)}
                trigger={
                  <Button variant="ghost" size="icon-sm" title={t`Add label`} aria-label={t`Add label`}>
                    <Tag className="h-4 w-4" />
                  </Button>
                }
              />
            )}
          </div>
        );
      },
    },
    { id: "type", accessorKey: "type", header: () => null, cell: () => null, enableHiding: false },
    {
      id: "validation",
      accessorFn: (row) => row.validation?.result ?? null,
      header: () => null,
      cell: () => null,
      enableHiding: false,
    },
    {
      id: "isUnread",
      accessorFn: (row) => (row.readAt === null ? "true" : "false"),
      header: () => null,
      cell: () => null,
      enableHiding: false,
    },
    {
      id: "labelId",
      accessorFn: (row) => row.labels?.map((label) => label.id) || [],
      header: () => null,
      cell: () => null,
      enableHiding: false,
    },
  ], [
    canAddLabels,
    canRemoveLabels,
    companiesById,
    handleAssignLabel,
    handleRowSelectionChange,
    handleUnassignLabel,
    labels,
    language,
    returnHref,
    t,
  ]);

  const table = useReactTable({
    data: documents,
    columns,
    getRowId: (row) => row.id,
    getCoreRowModel: getCoreRowModel(),
    onSortingChange: handleSortingChange,
    manualSorting: true,
    onColumnFiltersChange: handleColumnFiltersChange,
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    enableRowSelection: true,
    state: {
      sorting: sortingState,
      globalFilter,
      columnFilters,
      columnVisibility,
      rowSelection,
    },
    onGlobalFilterChange: setGlobalFilter,
    manualFiltering: true,
  });

  const filterConfigs = useMemo<FilterConfig<TransmittedDocumentWithoutBody>[]>(() => [
    ...(VIEW_STATUSES[view].length > 0
      ? [{
          id: "status",
          title: t`Status`,
          single: true,
          options: VIEW_STATUSES[view].map((status) => ({
            label: getDocumentStatusLabel(t, status),
            value: status,
          })),
        }]
      : []),
    {
      id: "type",
      title: t`Type`,
      single: true,
      options: STORED_DOCUMENT_TYPE_KEYS.map((value) => ({
        label: getDocumentTypeLabel(t, value),
        value,
      })),
    },
    {
      id: "validation",
      title: t`Validation`,
      single: true,
      options: [
        { label: t`Invalid`, value: "invalid" },
        { label: t`Not validated`, value: "not_supported" },
        { label: t`Validation unavailable`, value: "error" },
      ],
    },
    ...(canReadCompanies
      ? [{
          id: "companyId",
          title: t`Company`,
          options: companies.map((company) => ({
            label: company.name,
            value: company.id,
          })),
        }]
      : []),
    {
      id: "createdAt",
      title: t`Date`,
      single: true,
      customDateRange: true,
      options: [
        { label: t`Today`, value: "today" },
        { label: t`Last 7 days`, value: "7d" },
        { label: t`Last 30 days`, value: "30d" },
      ],
    },
    {
      id: "isUnread",
      title: t`Read status`,
      single: true,
      options: [
        { label: t`Unread`, value: "true", icon: Mail },
        { label: t`Read`, value: "false", icon: MailOpen },
      ],
    },
    ...(labels.length > 0
      ? [{
          id: "labelId",
          title: t`Label`,
          options: labels.map((label) => ({
            label: label.name,
            value: label.id,
          })),
        }]
      : []),
  ], [canReadCompanies, companies, labels, t, view]);

  const openDocument = useMemo(
    () => documents.find((document) => document.id === openDocumentId) ?? null,
    [documents, openDocumentId]
  );

  const viewLabels: Record<View, string> = {
    all: t`All`,
    sent: t`Sent`,
    received: t`Received`,
    failed: t`Failed`,
    unknown: t`Unknown outcome`,
    notSent: t`Not sent`,
  };

  const companyCount = companies.length;
  const isBulkBusy = isBulkMarkingAsRead || isBulkExporting || isBulkDownloadingPdfs || isBulkDeleting || bulkAssigningLabelId !== null;

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Documents` }]}
      description={
        companyCount > 1
          ? t`Everything your ${companyCount} companies sent and received over Peppol and email.`
          : t`Everything your company sent and received over Peppol and email.`
      }
      controls={[
        ...(canExport
          ? [
              <Button
                key="export"
                variant="outline"
                onClick={() => setIsExportDialogOpen(true)}
              >
                <Download className="h-4 w-4 mr-2" />
                {t`Export`}
              </Button>,
            ]
          : []),
        ...(isPlayground && canDelete
          ? [
              <ConfirmDialog
                key="delete-all"
                title={t`Delete all documents`}
                description={t`Every document in this playground is removed for good. This cannot be undone.`}
                confirmButtonText={t`Delete all`}
                onConfirm={handleDeleteAllDocuments}
                trigger={
                  <Button variant="destructive" disabled={playgroundTotal === 0}>
                    {t`Delete all`}
                  </Button>
                }
              />,
            ]
          : []),
      ]}
      aside={
        <EntityPanel panel={panel}>
          {openDocument && (
            <DocumentDetailPanel
              document={openDocument}
              companyName={companiesById.get(openDocument.companyId)}
              labels={labels}
              onClose={() => panel.close()}
              onToggleRead={
                canMarkAsRead ? () => handleToggleMarkAsRead(openDocument.id, openDocument.readAt) : undefined
              }
              onDownload={() => handleDownloadDocument(openDocument.id)}
              onDelete={
                canDelete
                  ? async () => {
                      await handleDeleteDocument(openDocument.id);
                      panel.close({ force: true });
                    }
                  : undefined
              }
              onAssignLabel={canAddLabels ? (label) => handleAssignLabel(openDocument.id, label.id) : undefined}
              onUnassignLabel={canRemoveLabels ? (label) => handleUnassignLabel(openDocument.id, label.id) : undefined}
              onDeliveryRetried={canRetry ? () => reloadDocument(openDocument.id) : undefined}
            />
          )}
        </EntityPanel>
      }
    >
      <Tabs
        value={view}
        onValueChange={(value) => {
          updateSearchParams((params) => {
            if (value === "all") params.delete("view");
            else params.set("view", String(value));
            params.delete("page");
          });
        }}
      >
        {/* On a narrow screen the tabs are wider than the page, so they scroll in their own strip. */}
        <div className="-mx-gutter max-md:overflow-x-auto max-md:[scrollbar-width:none]">
        <TabsList variant="line" className="w-max min-w-full justify-start px-gutter">
          {VIEWS.map((tab) => {
            const count = counts[tab];
            return (
              <TabsTrigger key={tab} value={tab} className="font-normal">
                {viewLabels[tab]}
                {count !== undefined && (
                  <span
                    className={cn(
                      "text-xs tabular-nums text-muted-foreground",
                      tab === "failed" && count.count > 0 && "text-warning-foreground"
                    )}
                  >
                    {formatNumber(count.count, language)}
                    {count.isCapped && "+"}
                  </span>
                )}
              </TabsTrigger>
            );
          })}
        </TabsList>
        </div>
      </Tabs>
      <>
          <DataTableToolbar
            table={table}
            searchPlaceholder={t`Number, party or Peppol ID`}
            enableGlobalSearch
            throttleGlobalSearch
            filterColumns={filterConfigs}
          />
          {/* Outside the bar and the menu, which both open it and may be gone by the time it confirms */}
          <ConfirmDialog
            open={isBulkDeleteDialogOpen}
            onOpenChange={setIsBulkDeleteDialogOpen}
            title={t`Delete selected documents`}
            description={
              selectedDocumentIds.length === 1
                ? t`The selected document and its delivery history are removed from Recommand. This cannot be undone.`
                : t`${selectedDocumentIds.length} documents and their delivery history are removed from Recommand. This cannot be undone.`
            }
            confirmButtonText={t`Delete documents`}
            onConfirm={handleBulkDelete}
          />
          <ContextMenu open={isContextMenuOpen} onOpenChange={handleContextMenuOpenChange}>
            <ContextMenuTrigger
              onContextMenu={(event) => {
                // Only a row opens the menu. In a hover card portalled out of
                // a row, the browser's own menu stays.
                if (!(event.target instanceof Element) || !event.target.closest("[data-document-id]")) {
                  event.preventBaseUIHandler();
                }
              }}
            >
              <DataTable
                columns={columns}
                table={table}
                arrangement="edge"
                rowProps={(row) => {
                  const documentId = row.original.id;
                  const props = panel.rowProps(documentId);
                  return {
                    ...props,
                    "data-document-id": documentId,
                    onMouseDown: (event: MouseEvent<HTMLElement>) => {
                      // Shift would otherwise select the text between the clicks
                      if (event.shiftKey && !isInteractiveTarget(event.target, event.currentTarget)) {
                        event.preventDefault();
                      }
                    },
                    onClick: (event: MouseEvent<HTMLElement>) => {
                      const isSelecting = event.metaKey || event.ctrlKey || event.shiftKey;
                      if (isSelecting && !isInteractiveTarget(event.target, event.currentTarget)) {
                        handleRowSelectionClick(documentId, event);
                        return;
                      }
                      props.onClick?.(event);
                    },
                  };
                }}
                keyboardNavigation={{
                  shortcuts: canMarkAsRead
                    ? [
                        {
                          key: "u",
                          label: t`Mark as read or unread`,
                          run: (row) => void handleToggleMarkAsRead(row.original.id, row.original.readAt),
                        },
                      ]
                    : [],
                }}
                isLoading={isLoading}
                virtualize={{
                  estimateRowHeight: 53,
                  overscan: 10,
                  initialSnapshot: initialVirtualSnapshot,
                  onSnapshotChange: handleVirtualSnapshotChange,
                }}
                infiniteScroll={{
                  hasMore,
                  isLoadingMore,
                  onLoadMore: handleLoadMore,
                  totalCount: totalDocuments,
                  error: loadMoreError,
                  thresholdRows: 12,
                }}
                scrollResetKey={feedQueryKey}
              />
            </ContextMenuTrigger>
            <ContextMenuContent className="min-w-48">
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t`${selectedDocumentIds.length} selected`}</DropdownMenuLabel>
                {canMarkAsRead && (
                  <>
                    <DropdownMenuItem onClick={() => handleBulkMarkAsRead(true)} disabled={isBulkBusy}>
                      <MailOpen />
                      {t`Mark as read`}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleBulkMarkAsRead(false)} disabled={isBulkBusy}>
                      <Mail />
                      {t`Mark as unread`}
                    </DropdownMenuItem>
                  </>
                )}
                {canAddLabels && (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger disabled={isBulkBusy}>
                      <Tag />
                      {t`Add label`}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      {labels.length === 0 ? (
                        <DropdownMenuItem disabled>{t`No labels available`}</DropdownMenuItem>
                      ) : (
                        labels.map((label) => (
                          <DropdownMenuItem key={label.id} onClick={() => handleBulkAssignLabel(label.id)}>
                            <span aria-hidden className="size-2 shrink-0" style={{ backgroundColor: label.colorHex }} />
                            <span className="truncate">{label.name}</span>
                          </DropdownMenuItem>
                        ))
                      )}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                )}
                <DropdownMenuItem onClick={handleBulkDownloadPdfs} disabled={isBulkBusy}>
                  <FileDown />
                  {selectedDocumentIds.length === 1 ? t`Download PDF` : t`Download PDFs`}
                </DropdownMenuItem>
                {canExport && (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger disabled={isBulkBusy}>
                      <Download />
                      {t`Download ZIP`}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      <DropdownMenuItem onClick={() => handleBulkExport("flat")}>
                        <FolderArchive />
                        {t`Flat UBL ZIP`}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => handleBulkExport("nested")}>
                        <FolderArchive />
                        {t`Nested ZIP`}
                      </DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                )}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={handleCopyDocumentIds}>
                <Copy />
                {selectedDocumentIds.length === 1 ? t`Copy document ID` : t`Copy document IDs`}
              </DropdownMenuItem>
              {canDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => setIsBulkDeleteDialogOpen(true)}
                    disabled={isBulkBusy}
                  >
                    <Trash2 />
                    {t`Delete`}
                  </DropdownMenuItem>
                </>
              )}
            </ContextMenuContent>
          </ContextMenu>
          {/* Floats over the list at the bottom of the screen, so a selection, made
              with a right click among other ways, never moves the rows */}
          {selectedDocumentIds.length > 0 && (
            <div className="pointer-events-none sticky bottom-4 z-20 flex justify-center">
              <div
                role="toolbar"
                aria-label={t`Bulk actions`}
                className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1 rounded-xl border bg-popover p-1.5 pl-3 text-popover-foreground shadow-lg"
              >
                <span className="mr-1 text-sm whitespace-nowrap tabular-nums text-muted-foreground">
                  {t`${selectedDocumentIds.length} selected`}
                </span>
                {canMarkAsRead && (
                  <Button variant="ghost" size="sm" onClick={() => handleBulkMarkAsRead(true)} disabled={isBulkBusy}>
                    {isBulkMarkingAsRead ? <Loader2 className="animate-spin" /> : <CheckCheck />}
                    {t`Mark as read`}
                  </Button>
                )}
                {canAddLabels && (
                  <DocumentLabelPicker
                    labels={labels}
                    assignedLabels={[]}
                    onAssign={(label) => handleBulkAssignLabel(label.id)}
                    title={t`Add label`}
                    emptyText={t`No labels available`}
                    align="center"
                    trigger={
                      <Button variant="ghost" size="sm" disabled={isBulkBusy}>
                        {bulkAssigningLabelId ? <Loader2 className="animate-spin" /> : <Tag />}
                        {t`Add label`}
                      </Button>
                    }
                  />
                )}
                {canExport && (
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<Button variant="ghost" size="sm" disabled={isBulkBusy} />}>
                      {isBulkExporting ? <Loader2 className="animate-spin" /> : <Download />}
                      {t`Download ZIP`}
                      <ChevronDown className="text-muted-foreground" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent side="top" align="center">
                      <DropdownMenuItem onClick={() => handleBulkExport("flat")}>
                        <FolderArchive />
                        {t`Flat UBL ZIP`}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => handleBulkExport("nested")}>
                        <FolderArchive />
                        {t`Nested ZIP`}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                {canDelete && (
                  <Button
                    variant="ghost-destructive"
                    size="sm"
                    disabled={isBulkBusy}
                    onClick={() => setIsBulkDeleteDialogOpen(true)}
                  >
                    <Trash2 />
                    {t`Delete`}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={clearSelection}
                  title={t`Clear selection (Esc)`}
                  aria-label={t`Clear selection`}
                  aria-keyshortcuts="Escape"
                >
                  <X />
                </Button>
              </div>
            </div>
          )}
      </>
      <ExportDocumentsDialog
        open={isExportDialogOpen}
        onOpenChange={setIsExportDialogOpen}
      />
    </PageTemplate>
  );
}

/**
 * Who the other party is, as far as the document says: its Peppol address, VAT
 * and enterprise numbers and its postal address, with a link to its other
 * documents.
 */
function CounterpartyCard({
  counterparty,
  onShowDocuments,
}: {
  counterparty: CounterpartyDetails;
  /** Narrows the list to the documents found by this search. */
  onShowDocuments: (search: string) => void;
}) {
  const { t } = useTranslation();
  const rows: [string, string | null, boolean][] = [
    [t`Peppol ID`, counterparty.address, true],
    [t`VAT`, counterparty.vatNumber, true],
    [t`Enterprise no.`, counterparty.enterpriseNumber, true],
    [
      t`Address`,
      [...counterparty.postalAddress, counterparty.country].filter(Boolean).join(", ") || null,
      false,
    ],
  ];
  const search = counterparty.address ?? counterparty.name;
  return (
    <div className="flex flex-col gap-3">
      <span className="font-medium">{counterparty.name ?? counterparty.address ?? "—"}</span>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-xs">
        {rows
          .filter(([, value]) => value)
          .map(([label, value, mono]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className={cn("break-words", mono && "font-mono")}>{value}</dd>
            </div>
          ))}
      </dl>
      {search && (
        <button
          type="button"
          onClick={() => onShowDocuments(search)}
          className="self-start text-xs font-medium underline-offset-4 hover:underline"
        >
          {t`Show documents`}
        </button>
      )}
    </div>
  );
}
