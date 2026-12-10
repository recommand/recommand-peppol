import { PageTemplate } from "@core/components/page-template";
import { rc } from "@recommand/lib/client";
import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { DataTable } from "@core/components/data-table";
import {
  type ColumnDef,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import type { ColumnFiltersState, RowSelectionState, SortingState, Updater } from "@tanstack/react-table";
import { useDataTableState } from "@core/hooks/use-data-table-state";
import { Button } from "@core/components/ui/button";
import { toast } from "@core/components/ui/sonner";
import { useActiveTeam } from "@core/hooks/user";
import { Trash2, Loader2, FolderArchive, Tag, CheckCheck, Mail, MailOpen, Download } from "lucide-react";
import { useIsPlayground } from "@peppol/lib/client/playgrounds";
import { stringifyActionFailure } from "@recommand/lib/utils";
import type { TransmittedDocumentWithoutBody } from "@peppol/data/transmitted-documents";
import type { TransmittedDocuments } from "@peppol/api/documents";
import type { Companies } from "@peppol/api/companies";
import type { Labels } from "@peppol/api/labels";
import { DataTablePagination } from "@core/components/data-table/pagination";
import {
  DataTableToolbar,
  type FilterConfig,
} from "@core/components/data-table/toolbar";
import { LabelBadge } from "@peppol/components/label-badge";
import { DocumentLabelPicker } from "@peppol/components/document-label-picker";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@core/components/ui/popover";
import type { Label } from "@peppol/types/label";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ConfirmDialog } from "@core/components/confirm-dialog";
import { ExportDocumentsDialog } from "@peppol/components/export-documents-dialog";
import type { ParsedOrUnknownDocumentType } from "@peppol/utils/type-repository/document-types/keys";
import { Checkbox } from "@core/components/ui/checkbox";
import { useTranslation } from "@core/hooks/use-translation";
import { getDocumentTypeLabel } from "@peppol/lib/client/document-type-labels";
import { STORED_DOCUMENT_TYPE_KEYS } from "@peppol/utils/type-repository/document-types/keys";
import { Tabs, TabsList, TabsTrigger } from "@core/components/ui/tabs";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { cn } from "@core/lib/utils";
import {
  DOCUMENT_STATUSES,
  type DocumentStatus,
  UNKNOWN_OUTCOME_AFTER_MS,
  getDocumentStatus,
  getDocumentStatusLabel,
  getDocumentStatusPixel,
} from "@peppol/lib/client/document-status";
import { formatAmount, formatDocumentTime, getDocumentSummary } from "@peppol/lib/client/document-summary";
import { DocumentDetailPanel } from "@peppol/components/documents/document-detail-panel";

const client = rc<TransmittedDocuments>("peppol");
const companiesClient = rc<Companies>("peppol");
const labelsClient = rc<Labels>("v1");

const VIEWS = ["all", "sent", "received", "failed", "unknown"] as const;
type View = (typeof VIEWS)[number];
const DATE_RANGES = ["today", "7d", "30d"] as const;
type DateRange = (typeof DATE_RANGES)[number];

type DocumentsQuery = {
  direction?: "incoming" | "outgoing";
  deliveryStatus?: "pending" | "delivered" | "failed";
  deliveryFailed?: "true";
  from?: Date;
  to?: Date;
};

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
};

/** The filters the API takes one value for, so choosing a second value replaces the first. */
const SINGLE_VALUE_FILTERS = ["status", "type", "createdAt"];

const LG_QUERY = "(min-width: 1024px)";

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
      return { deliveryStatus: "pending", to: unknownOutcomeBefore() };
    default:
      return {};
  }
}

function statusQuery(status: DocumentStatus | undefined): DocumentsQuery {
  switch (status) {
    case "received":
      return { direction: "incoming" };
    case "delivered":
      return { deliveryStatus: "delivered" };
    case "failed":
      return { deliveryFailed: "true" };
    case "sending":
      return { deliveryStatus: "pending", from: unknownOutcomeBefore() };
    case "unknown":
      return { deliveryStatus: "pending", to: unknownOutcomeBefore() };
    default:
      return {};
  }
}

function dateRangeQuery(range: DateRange | undefined): DocumentsQuery {
  if (!range) return {};
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  if (range === "7d") from.setDate(from.getDate() - 6);
  if (range === "30d") from.setDate(from.getDate() - 29);
  return { from };
}

/** Clicks on the controls inside a row do not open the document. */
function isInteractiveTarget(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest("button, a, input, label, [role=checkbox], [role=dialog]"));
}

export default function Page() {
  const { t, language } = useTranslation();
  const {
    page,
    limit,
    columnFilters,
    setColumnFilters,
    columnVisibility,
    setColumnVisibility,
    paginationState,
    onPaginationChange,
  } = useDataTableState({
    tableId: "documents",
    defaultLimit: 25,
    defaultColumnVisibility: {
      labels: false,
      type: false,
      isUnread: false,
      labelId: false,
    },
  });
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const view: View = VIEWS.includes(searchParams.get("view") as View) ? (searchParams.get("view") as View) : "all";
  const openDocumentId = searchParams.get("document");
  const setSearchParam = useCallback((key: string, value: string | null) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value === null) next.delete(key);
      else next.set(key, value);
      return next;
    }, { replace: true });
  }, [setSearchParams]);
  // Opens the document beside the list, or closes it when it is the one open.
  const toggleOpenDocument = useCallback((id: string) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (next.get("document") === id) next.delete("document");
      else next.set("document", id);
      return next;
    }, { replace: true });
  }, [setSearchParams]);
  const [counts, setCounts] = useState<Partial<Record<View, number>>>({});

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
    []
  );
  const [isLoading, setIsLoading] = useState(true);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [globalFilter, setGlobalFilter] = useState("");
  const [totalPages, setTotalPages] = useState(0);
  const [totalDocuments, setTotalDocuments] = useState(0);
  const [companies, setCompanies] = useState<{ id: string; name: string }[]>([]);
  const [labels, setLabels] = useState<Label[]>([]);
  const activeTeam = useActiveTeam();
  const isPlayground = useIsPlayground();
  const [isDeletingAll, setIsDeletingAll] = useState(false);
  const [isExportDialogOpen, setIsExportDialogOpen] = useState(false);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const lastSelectedDocumentIdRef = useRef<string | null>(null);
  const isShiftClickRef = useRef(false);
  const [isBulkMarkingAsRead, setIsBulkMarkingAsRead] = useState(false);
  const [isBulkExporting, setIsBulkExporting] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [bulkAssigningLabelId, setBulkAssigningLabelId] = useState<string | null>(null);

  const fetchCompanies = useCallback(async () => {
    if (!activeTeam?.id) {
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
  }, [activeTeam?.id]);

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
      excludeAttachments: true,
    };
  }, [columnFilters, globalFilter]);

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
        dateRangeQuery(single("createdAt") as DateRange | undefined)
      ),
      viewQuery(forView)
    );
  }, [columnFilters]);

  const fetchDocuments = useCallback(async () => {
    if (!activeTeam?.id) {
      setDocuments([]);
      setIsLoading(false);
      return;
    }

    try {
      const response = await client[":teamId"]["documents"].$get({
        param: { teamId: activeTeam.id },
        query: {
          ...baseQuery,
          ...filterQuery(view),
          page: page,
          limit: limit,
        },
      });
      const json = await response.json();

      if (!json.success) {
        console.error("Invalid API response format:", json);
        toast.error(t`Failed to load documents`);
        setDocuments([]);
      } else {
        setDocuments(
          json.documents.map((doc) => ({
            ...doc,
            readAt: doc.readAt ? new Date(doc.readAt) : null,
            createdAt: new Date(doc.createdAt),
            updatedAt: new Date(doc.updatedAt),
            labels: doc.labels || [],
          }))
        );
        setTotalPages(json.pagination.totalPages);
        setTotalDocuments(json.pagination.total);
      }
    } catch (error) {
      console.error("Error fetching documents:", error);
      toast.error(t`Failed to load documents`);
      setDocuments([]);
    } finally {
      setIsLoading(false);
    }
  }, [activeTeam?.id, page, limit, baseQuery, filterQuery, view, t]);

  const fetchCounts = useCallback(async () => {
    if (!activeTeam?.id) return;
    try {
      const results = await Promise.all(
        VIEWS.map(async (countedView) => {
          const response = await client[":teamId"]["documents"].$get({
            param: { teamId: activeTeam.id },
            query: {
              ...baseQuery,
              ...filterQuery(countedView),
              page: 1,
              limit: 1,
            },
          });
          const json = await response.json();
          return [countedView, json.success ? json.pagination.total : undefined] as const;
        })
      );
      setCounts(Object.fromEntries(results));
    } catch {
      setCounts({});
    }
  }, [activeTeam?.id, baseQuery, filterQuery]);

  const fetchLabels = useCallback(async () => {
    if (!activeTeam?.id) {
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
  }, [activeTeam?.id]);

  useEffect(() => {
    fetchCompanies();
  }, [fetchCompanies]);

  useEffect(() => {
    fetchLabels();
  }, [fetchLabels]);

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  useEffect(() => {
    fetchCounts();
  }, [fetchCounts]);

  const refresh = useCallback(() => {
    fetchDocuments();
    fetchCounts();
  }, [fetchDocuments, fetchCounts]);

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

  const handleRowSelectionChange = useCallback((
    documentId: string,
    visibleDocumentIds: string[],
    isSelected: boolean
  ) => {
    const lastSelectedDocumentId = lastSelectedDocumentIdRef.current;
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
    isShiftClickRef.current = false;
  }, []);

  const selectedDocumentIds = useMemo(
    () =>
      Object.entries(rowSelection)
        .filter(([, isSelected]) => isSelected)
        .map(([documentId]) => documentId),
    [rowSelection]
  );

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

  const handleDeleteDocument = useCallback(async (id: string) => {
    if (!activeTeam?.id) return;

    try {
      const response = await client[":teamId"]["documents"][
        ":documentId"
      ].$delete({
        param: {
          teamId: activeTeam.id,
          documentId: id,
        },
      });
      const json = await response.json();
      if (!json.success) {
        throw new Error(stringifyActionFailure(json.errors));
      }
      toast.success(t`Document deleted successfully`);
      refresh();
    } catch (error) {
      toast.error(t`Failed to delete document`);
    }
  }, [activeTeam?.id, refresh, t]);

  const handleDeleteAllDocuments = useCallback(async () => {
    if (!activeTeam?.id || !isPlayground) return;

    setIsDeletingAll(true);
    try {
      const response = await client[":teamId"]["documents"]["all"].$delete({
        param: { teamId: activeTeam.id },
      });
      const json = await response.json();
      if (!json.success) {
        throw new Error(stringifyActionFailure(json.errors));
      }
      toast.success(t`All documents deleted successfully`);
      refresh();
    } catch (error) {
      toast.error(t`Failed to delete all documents`);
    } finally {
      setIsDeletingAll(false);
    }
  }, [activeTeam?.id, isPlayground, refresh, t]);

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
      refresh();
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
  }, [activeTeam?.id, refresh, t]);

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
  }, [activeTeam?.id, documents, labels, t]);

  const handleBulkMarkAsRead = useCallback(async () => {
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
              readAt: document.readAt ?? new Date(),
            }
          : document
      )
    );

    try {
      const response = await client[":teamId"]["documents"]["bulk-mark-as-read"].$post({
        param: { teamId: activeTeam.id },
        json: {
          documentIds: selectedDocumentIds,
          read: true,
        },
      });
      const json = await response.json();

      if (!json.success) {
        throw new Error(stringifyActionFailure(json.errors));
      }

      toast.success(t`${selectedDocumentIds.length} documents marked as read`);
      refresh();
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
      toast.error(error instanceof Error ? error.message : t`Failed to mark documents as read`);
    } finally {
      setIsBulkMarkingAsRead(false);
    }
  }, [activeTeam?.id, documents, selectedDocumentIds, refresh, t]);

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

      toast.success(t`Label added to ${selectedDocumentIds.length} documents`);
      refresh();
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
  }, [activeTeam?.id, documents, labels, selectedDocumentIds, refresh, t]);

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

      toast.success(t`${selectedDocumentIds.length} documents deleted`);
      refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t`Failed to delete documents`);
      throw error;
    } finally {
      setIsBulkDeleting(false);
    }
  }, [activeTeam?.id, selectedDocumentIds, refresh, t]);

  const columns = useMemo<ColumnDef<TransmittedDocumentWithoutBody>[]>(() => [
    {
      id: "select",
      header: ({ table }) => (
        <Checkbox
          checked={table.getIsAllPageRowsSelected()}
          indeterminate={
            table.getIsSomePageRowsSelected() && !table.getIsAllPageRowsSelected()
          }
          onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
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
      header: t`Document`,
      meta: { label: t`Document` },
      cell: ({ row }) => {
        const summary = getDocumentSummary(row.original);
        const outgoing = row.original.direction === "outgoing";
        return (
          <div className="flex flex-col items-start">
            <Link
              to={`/documents/${row.original.id}`}
              className="rounded-sm font-mono text-sm outline-none hover:underline hover:underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
              onClick={(event) => {
                // A plain click or Enter does what clicking the row does. With
                // a modifier key the browser opens the page in a new tab or window.
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                if (!window.matchMedia(LG_QUERY).matches) return;
                event.preventDefault();
                toggleOpenDocument(row.original.id);
              }}
            >
              {summary.number ?? row.original.id.slice(0, 12)}
            </Link>
            <span className="text-xs text-muted-foreground">
              <span aria-hidden="true">{outgoing ? "↗" : "↙"}</span>
              <span className="sr-only">{outgoing ? t`Sent` : t`Received`}</span>{" "}
              {getDocumentTypeLabel(t, row.original.type)}
            </span>
          </div>
        );
      },
      enableHiding: false,
    },
    {
      id: "counterparty",
      header: t`Counterparty`,
      meta: { label: t`Counterparty` },
      cell: ({ row }) => {
        const summary = getDocumentSummary(row.original);
        const unread = row.original.direction === "incoming" && row.original.readAt === null;
        return (
          <div className="flex max-w-44 min-w-0 flex-col">
            <span className={cn("truncate", unread && "font-semibold")}>
              {summary.counterpartyName ?? summary.counterpartyAddress ?? "—"}
            </span>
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
      id: "companyId",
      accessorKey: "companyId",
      header: t`Company`,
      meta: { label: t`Company` },
      cell: ({ row }) => (
        <div className="max-w-36 truncate text-muted-foreground">{companiesById.get(row.original.companyId) ?? row.original.companyId}</div>
      ),
    },
    {
      id: "amount",
      header: () => <div className="text-right">{t`Amount`}</div>,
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
      id: "createdAt",
      accessorKey: "createdAt",
      header: () => <div className="text-right">{t`Time`}</div>,
      meta: { label: t`Time` },
      cell: ({ row }) => {
        const date = new Date(row.original.createdAt);
        return (
          <div
            className="text-right text-xs whitespace-nowrap text-muted-foreground"
            title={date.toLocaleString(language, { dateStyle: "medium", timeStyle: "medium" })}
          >
            {formatDocumentTime(date, language)}
          </div>
        );
      },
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
                onRemove={() => handleUnassignLabel(documentId, label.id)}
              />
            ))}
            <DocumentLabelPicker
              labels={labels}
              assignedLabels={documentLabels}
              onAssign={(label) => handleAssignLabel(documentId, label.id)}
              title={t`Assign Labels`}
              trigger={
                <Button variant="ghost" size="icon-sm" title={t`Add label`}>
                  <Tag className="h-4 w-4" />
                </Button>
              }
            />
          </div>
        );
      },
    },
    { id: "type", accessorKey: "type", header: () => null, cell: () => null, enableHiding: false },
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
    companiesById,
    handleAssignLabel,
    handleRowSelectionChange,
    handleUnassignLabel,
    labels,
    language,
    t,
    toggleOpenDocument,
  ]);

  const table = useReactTable({
    data: documents,
    columns,
    getRowId: (row) => row.id,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    onSortingChange: setSorting,
    onColumnFiltersChange: handleColumnFiltersChange,
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    enableRowSelection: true,
    state: {
      sorting,
      globalFilter,
      columnFilters,
      columnVisibility,
      pagination: paginationState,
      rowSelection,
    },
    onGlobalFilterChange: setGlobalFilter,
    onPaginationChange,
    pageCount: totalPages,
    rowCount: totalDocuments,
    manualPagination: true,
    manualFiltering: true,
  });

  const filterConfigs = useMemo<FilterConfig<TransmittedDocumentWithoutBody>[]>(() => [
    ...(VIEW_STATUSES[view].length > 0
      ? [{
          id: "status",
          title: t`Status`,
          options: VIEW_STATUSES[view].map((status) => ({
            label: getDocumentStatusLabel(t, status),
            value: status,
          })),
        }]
      : []),
    {
      id: "type",
      title: t`Type`,
      options: STORED_DOCUMENT_TYPE_KEYS.map((value) => ({
        label: getDocumentTypeLabel(t, value),
        value,
      })),
    },
    {
      id: "companyId",
      title: t`Company`,
      options: companies.map((company) => ({
        label: company.name,
        value: company.id,
      })),
    },
    {
      id: "createdAt",
      title: t`Date`,
      options: [
        { label: t`Today`, value: "today" },
        { label: t`Last 7 days`, value: "7d" },
        { label: t`Last 30 days`, value: "30d" },
      ],
    },
    {
      id: "isUnread",
      title: t`Read status`,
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
  ], [companies, labels, t, view]);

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
  };

  const companyCount = companies.length;

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Documents` }]}
      description={
        companyCount > 1
          ? t`Everything your ${companyCount} companies sent and received over Peppol and email.`
          : t`Everything your company sent and received over Peppol and email.`
      }
      controls={[
        <Button
          key="export"
          variant="outline"
          onClick={() => setIsExportDialogOpen(true)}
        >
          <Download className="h-4 w-4 mr-2" />
          {t`Export`}
        </Button>,
        ...(isPlayground
          ? [
              <ConfirmDialog
                key="delete-all"
                title={t`Delete All Documents`}
                description={t`Are you sure you want to delete all documents? This action cannot be undone. All documents in this playground will be permanently removed.`}
                confirmButtonText={t`Delete All`}
                onConfirm={handleDeleteAllDocuments}
                isLoading={isDeletingAll}
                trigger={
                  <Button variant="destructive" disabled={isDeletingAll}>
                    {isDeletingAll ? (
                      <>
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        {t`Deleting...`}
                      </>
                    ) : (
                      <>
                        <Trash2 className="h-4 w-4 mr-2" />
                        {t`Delete All`}
                      </>
                    )}
                  </Button>
                }
              />,
            ]
          : []),
      ]}
      aside={openDocument && (
        <DocumentDetailPanel
          document={openDocument}
          companyName={companiesById.get(openDocument.companyId)}
          onClose={() => setSearchParam("document", null)}
          onToggleRead={() => handleToggleMarkAsRead(openDocument.id, openDocument.readAt)}
          onDownload={() => handleDownloadDocument(openDocument.id)}
          onDelete={async () => {
            await handleDeleteDocument(openDocument.id);
            setSearchParam("document", null);
          }}
        />
      )}
    >
      <Tabs
        value={view}
        onValueChange={(value) => {
          setSearchParam("view", value === "all" ? null : String(value));
          onPaginationChange({ pageIndex: 0, pageSize: limit });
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
                      tab === "failed" && count > 0 && "text-warning-foreground"
                    )}
                  >
                    {count.toLocaleString(language)}
                  </span>
                )}
              </TabsTrigger>
            );
          })}
        </TabsList>
        </div>
      </Tabs>
      {isLoading ? (
        <div className="flex items-center justify-center py-8">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <>
          <DataTableToolbar
            table={table}
            searchPlaceholder={t`Number, party or Peppol ID`}
            enableGlobalSearch
            throttleGlobalSearch
            filterColumns={filterConfigs}
          />
            {selectedDocumentIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-3">
              <span className="text-sm text-muted-foreground">
                {t`${selectedDocumentIds.length} selected`}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={handleBulkMarkAsRead}
                disabled={isBulkMarkingAsRead || isBulkExporting || isBulkDeleting || bulkAssigningLabelId !== null}
              >
                {isBulkMarkingAsRead ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <CheckCheck className="mr-2 h-4 w-4" />
                )}
                {t`Mark as read`}
              </Button>
              <Popover>
                <PopoverTrigger render={<Button
                    variant="outline"
                    size="sm"
                    disabled={isBulkMarkingAsRead || isBulkExporting || isBulkDeleting || bulkAssigningLabelId !== null} />}>
                    {bulkAssigningLabelId ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Tag className="mr-2 h-4 w-4" />
                    )}
                    {t`Add label`}
                  </PopoverTrigger>
                <PopoverContent className="w-64 p-0" align="start">
                  <div className="p-2">
                    <div className="mb-2 text-sm font-medium">{t`Assign label`}</div>
                    <div className="max-h-64 space-y-1 overflow-y-auto">
                      {labels.map((label) => (
                        <button
                          key={label.id}
                          onClick={() => handleBulkAssignLabel(label.id)}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                        >
                          <div
                            className="h-3 w-3 rounded-full"
                            style={{ backgroundColor: label.colorHex }}
                          />
                          <span className="flex-1">{label.name}</span>
                        </button>
                      ))}
                      {labels.length === 0 && (
                        <div className="px-2 py-1.5 text-sm text-muted-foreground">
                          {t`No labels available`}
                        </div>
                      )}
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
              <Popover>
                <PopoverTrigger render={<Button
                    variant="outline"
                    size="sm"
                    disabled={isBulkMarkingAsRead || isBulkExporting || isBulkDeleting || bulkAssigningLabelId !== null} />}>
                    {isBulkExporting ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="mr-2 h-4 w-4" />
                    )}
                    {t`Download ZIP`}
                  </PopoverTrigger>
                <PopoverContent className="w-56 p-2" align="start">
                  <div className="space-y-1">
                    <button
                      onClick={() => handleBulkExport("flat")}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                    >
                      <FolderArchive className="h-4 w-4" />
                      <span>{t`Flat UBL ZIP`}</span>
                    </button>
                    <button
                      onClick={() => handleBulkExport("nested")}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                    >
                      <FolderArchive className="h-4 w-4" />
                      <span>{t`Nested ZIP`}</span>
                    </button>
                  </div>
                </PopoverContent>
              </Popover>
              <ConfirmDialog
                title={t`Delete Selected Documents`}
                description={t`Are you sure you want to delete ${selectedDocumentIds.length} selected documents? This action cannot be undone.`}
                confirmButtonText={t`Delete`}
                onConfirm={handleBulkDelete}
                isLoading={isBulkDeleting}
                trigger={
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={isBulkMarkingAsRead || isBulkExporting || isBulkDeleting || bulkAssigningLabelId !== null}
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    {t`Delete`}
                  </Button>
                }
              />
            </div>
          )}
          <DataTable
            columns={columns}
            table={table}
            arrangement="edge"
            rowClassName={(row) =>
              cn("cursor-pointer", row.original.id === openDocumentId && "bg-active hover:bg-active")
            }
            rowProps={(row) => ({
              onClick: (event) => {
                if (isInteractiveTarget(event.target)) return;
                if (!window.matchMedia(LG_QUERY).matches) {
                  navigate(`/documents/${row.original.id}`);
                  return;
                }
                toggleOpenDocument(row.original.id);
              },
            })}
          />
          <DataTablePagination table={table} variant="compact" />
        </>
      )}
      <ExportDocumentsDialog
        open={isExportDialogOpen}
        onOpenChange={setIsExportDialogOpen}
      />
    </PageTemplate>
  );
}
