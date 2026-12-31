import { PageTemplate } from "@core/components/page-template";
import { DataTable } from "@core/components/data-table";
import { ColumnHeader } from "@core/components/data-table/column-header";
import { DataTablePagination } from "@core/components/data-table/pagination";
import { DataTableViewOptions } from "@core/components/data-table/toolbar/view-options";
import { AsyncButton } from "@core/components/async-button";
import { DateTime } from "@core/components/date-time";
import { EntityPanel, useEntityPanel } from "@core/components/entity-panel";
import { Button } from "@core/components/ui/button";
import { Input } from "@core/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@core/components/ui/tabs";
import { toast } from "@core/components/ui/sonner";
import { useDataTableState } from "@core/hooks/use-data-table-state";
import { useTranslation } from "@core/hooks/use-translation";
import { useActiveTeam, usePermissionChecker } from "@core/hooks/user";
import { formatNumber } from "@core/lib/number-format";
import { rc } from "@recommand/lib/client";
import { stringifyActionFailure } from "@recommand/lib/utils";
import {
  type AddressBook,
  type AddressBookEntry,
  type AddressBookEntryInput,
  type AddressBookLabel,
  AddressBookPanel,
} from "@peppol/components/address-book-panel";
import type { Customers } from "@peppol/api/customers";
import type { Suppliers } from "@peppol/api/suppliers";
import type { CustomerSort } from "@peppol/data/customers";
import type { SupplierSort } from "@peppol/data/suppliers";
import type { Labels } from "@peppol/api/labels";
import type { Label } from "@peppol/types/label";
import { LabelBadge } from "@peppol/components/label-badge";
import {
  type ColumnDef,
  getCoreRowModel,
  type SortingState,
  type Updater,
  useReactTable,
} from "@tanstack/react-table";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

const customersClient = rc<Customers>("v1");
const suppliersClient = rc<Suppliers>("v1");
const labelsClient = rc<Labels>("v1");

export type { AddressBook };

type Entry = AddressBookEntry;

type Page = { entries: Entry[]; total: number; totalPages: number };

/**
 * A page of one address book, to tell it apart from the other book's while
 * that loads, and the search it was found with.
 */
type LoadedPage = Page & { book: AddressBook | null; query: string };

/** The address books, in the order of their tabs. */
const BOOKS: AddressBook[] = ["customers", "suppliers"];

const EXPORT_PAGE_SIZE = 100;
const NEW_ENTRY = "new";

/** The columns each list can be sorted on; the server sorts, as the list is paged. */
const SORTABLE_COLUMNS: Record<AddressBook, string[]> = {
  customers: ["name", "city", "createdAt"],
  suppliers: ["name", "createdAt"],
};

/** The table's sorting as the list endpoint's `sort`, or undefined for its default order. */
function toSortParam(book: AddressBook, sorting: SortingState) {
  const first = sorting[0];
  if (!first || !SORTABLE_COLUMNS[book].includes(first.id)) return undefined;
  return `${first.desc ? "-" : ""}${first.id}`;
}

function normalizeEntry(row: Entry): Entry {
  return { ...row, peppolAddresses: Array.isArray(row.peppolAddresses) ? row.peppolAddresses : [] };
}

async function fetchPage(
  book: AddressBook,
  teamId: string,
  query: { page: number; limit: number; search?: string; sort?: string }
): Promise<Page> {
  const response =
    book === "customers"
      ? await customersClient[":teamId"]["customers"].$get({
          param: { teamId },
          query: { ...query, sort: query.sort as CustomerSort | undefined },
        })
      : await suppliersClient[":teamId"]["suppliers"].$get({
          param: { teamId },
          query: { ...query, sort: query.sort as SupplierSort | undefined },
        });
  const json = await response.json();
  if (!json.success) throw new Error("Failed to load the address book");
  const rows = ("customers" in json ? json.customers : "suppliers" in json ? json.suppliers : []) as Entry[];
  return {
    entries: rows.map(normalizeEntry),
    // The list endpoints return the total as a string.
    total: Number(json.pagination?.total ?? 0),
    totalPages: Number(json.pagination?.totalPages ?? 0),
  };
}

/** One entry by its ID or external ID, or null when there is no such entry. */
async function fetchEntry(book: AddressBook, teamId: string, id: string): Promise<Entry | null> {
  const response =
    book === "customers"
      ? await customersClient[":teamId"]["customers"][":customerId"].$get({ param: { teamId, customerId: id } })
      : await suppliersClient[":teamId"]["suppliers"][":supplierId"].$get({ param: { teamId, supplierId: id } });
  if (response.status === 404) return null;
  const json = await response.json();
  if (!json.success) throw new Error(stringifyActionFailure(json.errors));
  const row = ("customer" in json ? json.customer : "supplier" in json ? json.supplier : null) as Entry | null;
  return row && normalizeEntry(row);
}

/** Today in the user's time zone, as YYYY-MM-DD, for file names. */
function localDateStamp(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function csvCell(value: string | null | undefined) {
  const text = value ?? "";
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(book: AddressBook, entries: Entry[]) {
  const header =
    book === "customers"
      ? ["Name", "External ID", "VAT number", "Enterprise number", "Peppol IDs", "Address", "Postal code", "City", "Country", "Email", "Phone", "Created"]
      : ["Name", "External ID", "VAT number", "Peppol IDs", "Labels", "Created"];
  const rows = entries.map((entry) =>
    book === "customers"
      ? [
          entry.name,
          entry.externalId,
          entry.vatNumber,
          entry.enterpriseNumber,
          entry.peppolAddresses.join(" "),
          entry.address,
          entry.postalCode,
          entry.city,
          entry.country,
          entry.email,
          entry.phone,
          entry.createdAt,
        ]
      : [
          entry.name,
          entry.externalId,
          entry.vatNumber,
          entry.peppolAddresses.join(" "),
          (entry.labels ?? []).map((label) => label.name).join(", "),
          entry.createdAt,
        ]
  );
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
}

function download(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

/** An empty cell. */
function Empty() {
  return <span className="text-sm text-muted-foreground">—</span>;
}

/**
 * The customer and supplier address books on one page, with a tab for each.
 * Entries can be looked up, added, edited, deleted and exported; the open
 * entry is in the URL as `?customer=<id>` or `?supplier=<id>`, or `new`.
 * A book the user may not read has no tab.
 */
export function AddressBooksPage() {
  const { t, language } = useTranslation();
  const activeTeam = useActiveTeam();
  const teamId = activeTeam?.id;
  const [searchParams, setSearchParams] = useSearchParams();
  const hasPermission = usePermissionChecker();
  const canReadCustomers = hasPermission("exchange.customers.read");
  const canReadSuppliers = hasPermission("exchange.suppliers.read");
  const canReadLabels = hasPermission("exchange.labels.read");
  const canReadBook = { customers: canReadCustomers, suppliers: canReadSuppliers };
  const requestedBook: AddressBook = searchParams.get("tab") === "suppliers" ? "suppliers" : "customers";
  const book = canReadBook[requestedBook] ? requestedBook : (BOOKS.find((name) => canReadBook[name]) ?? requestedBook);
  const canEdit = hasPermission(`exchange.${book}.write`);
  const canDelete = hasPermission(`exchange.${book}.delete`);
  const isCustomers = book === "customers";
  const {
    page,
    setPage,
    limit,
    paginationState,
    onPaginationChange,
    sortingState,
    onSortingChange,
    columnVisibility,
    setColumnVisibility,
  } = useDataTableState({
    tableId: book,
    defaultLimit: 10,
  });
  const sort = toSortParam(book, sortingState);
  const handleSortingChange = useCallback(
    (updater: Updater<SortingState>) => {
      onSortingChange(updater);
      setPage(1);
    },
    [onSortingChange, setPage]
  );

  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<LoadedPage>({ entries: [], total: 0, totalPages: 0, book: null, query: "" });
  const [isLoading, setIsLoading] = useState(true);
  const [totals, setTotals] = useState<Record<AddressBook, number | null>>({ customers: null, suppliers: null });
  const [teamLabels, setTeamLabels] = useState<Label[]>([]);
  // An entry opened from a link that is not on the current page of the list.
  const [loaded, setLoaded] = useState<{ book: AddressBook; id: string; entry: Entry | null } | null>(null);
  const [isPanelDirty, setIsPanelDirty] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);

  // Placeholder rows only until this book's first page is there; later pages
  // and searches keep the rows in place while they load.
  const isShowingOtherBook = data.book !== book;

  // Once a new entry is created, its form makes way for the entry without
  // asking. A search that leaves the open entry out closes it. An entry only
  // not on the page shown, such as one opened from a link, stays open, and
  // without a search the book has every entry, the open one too.
  const panelParam = isCustomers ? "customer" : "supplier";
  const linkedId = searchParams.get(panelParam);
  const panel = useEntityPanel({
    filters: data.query,
    isDirty: isPanelDirty && createdId === null,
    param: panelParam,
    visibleIds:
      isLoading || isShowingOtherBook
        ? null
        : [
            NEW_ENTRY,
            ...data.entries.map((entry) => entry.id),
            ...(data.query === "" && linkedId ? [linkedId] : []),
          ],
  });
  const { openId, open: openPanel, close: closePanel } = panel;

  useEffect(() => {
    if (createdId === null) return;
    setCreatedId(null);
    openPanel(createdId);
  }, [createdId, openPanel]);

  useEffect(() => {
    const timeout = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timeout);
  }, [search]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of language needs no new request.
  const fetchEntries = useCallback(async () => {
    if (!teamId) {
      setData({ entries: [], total: 0, totalPages: 0, book, query });
      setIsLoading(false);
      return;
    }
    try {
      const result = await fetchPage(book, teamId, { page, limit, search: query || undefined, sort });
      // Deleting the last entries of the last page leaves that page empty.
      if (result.entries.length === 0 && result.totalPages > 0 && page > result.totalPages) {
        setPage(result.totalPages);
        return;
      }
      setData({ ...result, book, query });
    } catch (error) {
      console.error("Error fetching address book:", error);
      toast.error(book === "customers" ? t`Failed to load customers` : t`Failed to load suppliers`);
      setData({ entries: [], total: 0, totalPages: 0, book, query });
    } finally {
      setIsLoading(false);
    }
  }, [teamId, book, page, limit, query, sort, setPage]);

  useEffect(() => {
    setIsLoading(true);
    fetchEntries();
  }, [fetchEntries]);

  const fetchTotals = useCallback(() => {
    if (!teamId) return () => {};
    let cancelled = false;
    Promise.all(
      BOOKS.map(async (name) => {
        const canRead = name === "customers" ? canReadCustomers : canReadSuppliers;
        if (!canRead) return null;
        try {
          return (await fetchPage(name, teamId, { page: 1, limit: 1 })).total;
        } catch {
          return null;
        }
      })
    ).then(([customers, suppliers]) => {
      if (!cancelled) setTotals({ customers, suppliers });
    });
    return () => {
      cancelled = true;
    };
  }, [teamId, canReadCustomers, canReadSuppliers]);

  useEffect(() => fetchTotals(), [fetchTotals]);

  useEffect(() => {
    if (book !== "suppliers" || !teamId || !canReadLabels) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await labelsClient[":teamId"]["labels"].$get({ param: { teamId } });
        const json = await response.json();
        if (!cancelled && json.success) setTeamLabels(json.labels as Label[]);
      } catch (error) {
        console.error("Error fetching labels:", error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [book, teamId, canReadLabels]);

  const isNew = canEdit && openId === NEW_ENTRY;
  const listedEntry = openId && !isNew ? data.entries.find((entry) => entry.id === openId) : undefined;
  const loadedEntry = loaded && loaded.book === book && loaded.id === openId ? loaded.entry : undefined;
  const openEntry = listedEntry ?? loadedEntry ?? null;
  const needsLoad = Boolean(teamId && openId && !isNew && !isLoading && !listedEntry && loadedEntry === undefined);

  useEffect(() => {
    if (!needsLoad || !teamId || !openId) return;
    let cancelled = false;
    fetchEntry(book, teamId, openId)
      .then((entry) => {
        if (cancelled) return;
        if (!entry) toast.error(book === "customers" ? t`Customer not found` : t`Supplier not found`);
        setLoaded({ book, id: openId, entry });
      })
      .catch((error) => {
        if (cancelled) return;
        console.error("Error fetching address book entry:", error);
        toast.error(book === "customers" ? t`Failed to load customers` : t`Failed to load suppliers`);
        setLoaded({ book, id: openId, entry: null });
      });
    return () => {
      cancelled = true;
    };
  }, [needsLoad, book, teamId, openId, t]);

  useEffect(() => {
    if (loadedEntry === null) closePanel({ force: true });
  }, [loadedEntry, closePanel]);

  const syncSupplierLabels = async (supplier: Entry, labelIds: string[]): Promise<Entry> => {
    if (!teamId) return supplier;
    const current = (supplier.labels ?? []).map((label) => label.id);
    const changes = [
      ...labelIds.filter((id) => !current.includes(id)).map((labelId) => ({ labelId, assign: true })),
      ...current.filter((id) => !labelIds.includes(id)).map((labelId) => ({ labelId, assign: false })),
    ];
    if (changes.length === 0) return supplier;
    const assigned = new Set(current);
    const errors: string[] = [];
    await Promise.all(
      changes.map(async ({ labelId, assign }) => {
        const param = { teamId, supplierId: supplier.id, labelId };
        const endpoint = suppliersClient[":teamId"]["suppliers"][":supplierId"]["labels"][":labelId"];
        try {
          const response = assign ? await endpoint.$post({ param }) : await endpoint.$delete({ param });
          const json = await response.json();
          if (!json.success) {
            errors.push(stringifyActionFailure(json.errors));
            return;
          }
          if (assign) assigned.add(labelId);
          else assigned.delete(labelId);
        } catch (error) {
          console.error("Error updating supplier labels:", error);
          errors.push(t`Failed to save supplier`);
        }
      })
    );
    if (errors.length > 0) toast.error(errors[0]);
    const known: AddressBookLabel[] = [...(supplier.labels ?? []), ...teamLabels];
    const ordered = [...current.filter((id) => assigned.has(id)), ...labelIds.filter((id) => assigned.has(id) && !current.includes(id))];
    return {
      ...supplier,
      labels: ordered.flatMap((id) => {
        const label = known.find((entry) => entry.id === id);
        return label ? [{ id: label.id, name: label.name, colorHex: label.colorHex }] : [];
      }),
    };
  };

  const handleSave = async (input: AddressBookEntryInput): Promise<Entry> => {
    if (!teamId) throw new Error(isCustomers ? t`Failed to save customer` : t`Failed to save supplier`);
    const id = isNew ? undefined : openEntry?.id;
    const response = isCustomers
      ? await customersClient[":teamId"]["customers"].$post({
          param: { teamId },
          json: {
            id,
            name: input.name,
            externalId: input.externalId,
            vatNumber: input.vatNumber,
            enterpriseNumber: input.enterpriseNumber,
            peppolAddresses: input.peppolAddresses,
            address: input.address,
            city: input.city,
            postalCode: input.postalCode,
            country: input.country,
            email: input.email,
            phone: input.phone,
          },
        })
      : await suppliersClient[":teamId"]["suppliers"].$post({
          param: { teamId },
          json: {
            id,
            name: input.name,
            externalId: input.externalId,
            vatNumber: input.vatNumber,
            peppolAddresses: input.peppolAddresses,
          },
        });
    const json = await response.json();
    if (!json.success) throw new Error(stringifyActionFailure(json.errors));
    const row = ("customer" in json ? json.customer : "supplier" in json ? json.supplier : null) as Entry | null;
    if (!row) throw new Error(isCustomers ? t`Failed to save customer` : t`Failed to save supplier`);
    let saved = normalizeEntry(row);
    if (!isCustomers) saved = await syncSupplierLabels(saved, input.labelIds);

    if (id) {
      toast.success(isCustomers ? t`Customer updated successfully` : t`Supplier updated successfully`);
      setData((current) => ({ ...current, entries: current.entries.map((entry) => (entry.id === saved.id ? saved : entry)) }));
      if (openId) setLoaded({ book, id: openId, entry: saved });
    } else {
      toast.success(isCustomers ? t`Customer created successfully` : t`Supplier created successfully`);
      setLoaded({ book, id: saved.id, entry: saved });
      // The newest entry is first on the first page of the unfiltered list.
      setSearch("");
      setQuery("");
      if (page !== 1) setPage(1);
      else if (!query) fetchEntries();
      fetchTotals();
      setCreatedId(saved.id);
    }
    return saved;
  };

  const handleDelete = async (entry: Entry) => {
    if (!teamId) return false;
    const response = isCustomers
      ? await customersClient[":teamId"]["customers"][":customerId"].$delete({ param: { teamId, customerId: entry.id } })
      : await suppliersClient[":teamId"]["suppliers"][":supplierId"].$delete({ param: { teamId, supplierId: entry.id } });
    const json = await response.json();
    if (!json.success) throw new Error(stringifyActionFailure(json.errors));
    toast.success(isCustomers ? t`Customer deleted successfully` : t`Supplier deleted successfully`);
    closePanel({ force: true });
    fetchEntries();
    fetchTotals();
  };

  const switchBook = (next: AddressBook) => {
    setSearch("");
    setQuery("");
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current);
        params.delete("page");
        params.delete("sort");
        params.delete("customer");
        params.delete("supplier");
        if (next === "customers") params.delete("tab");
        else params.set("tab", next);
        return params;
      },
      { replace: true }
    );
  };

  const exportCsv = async () => {
    if (!teamId) return;
    try {
      const entries: Entry[] = [];
      for (let current = 1; ; current++) {
        const result = await fetchPage(book, teamId, { page: current, limit: EXPORT_PAGE_SIZE, sort });
        entries.push(...result.entries);
        if (current >= result.totalPages) break;
      }
      download(`${book}-${localDateStamp()}.csv`, toCsv(book, entries));
    } catch (error) {
      console.error("Error exporting address book:", error);
      toast.error(t`Failed to export`);
    }
  };

  const columns = useMemo<ColumnDef<Entry>[]>(() => {
    const name: ColumnDef<Entry> = {
      id: "name",
      accessorFn: (entry) => entry.name,
      header: ({ column }) => <ColumnHeader column={column} title={t`Name`} />,
      meta: { label: t`Name` },
      enableHiding: false,
      cell: ({ row }) => (
        <div className="flex flex-col gap-0.5">
          <span className="font-medium">{row.original.name}</span>
          {row.original.vatNumber && (
            <span className="font-mono text-xs text-muted-foreground">{row.original.vatNumber}</span>
          )}
        </div>
      ),
    };
    const peppolId: ColumnDef<Entry> = {
      id: "peppolId",
      accessorFn: (entry) => entry.peppolAddresses.join(" "),
      header: t`Peppol ID`,
      meta: { label: t`Peppol ID` },
      enableSorting: false,
      cell: ({ row }) =>
        row.original.peppolAddresses.length > 0 ? (
          <div className="flex flex-col gap-0.5">
            {row.original.peppolAddresses.map((address) => (
              <span key={address} className="font-mono text-sm">
                {address}
              </span>
            ))}
          </div>
        ) : (
          <Empty />
        ),
    };
    const created: ColumnDef<Entry> = {
      id: "createdAt",
      accessorFn: (entry) => entry.createdAt,
      header: ({ column }) => <ColumnHeader column={column} title={t`Created`} className="justify-end" />,
      meta: { label: t`Created` },
      cell: ({ row }) => (
        <div className="text-right text-sm text-foreground/80">
          <DateTime value={row.original.createdAt} format="date" />
        </div>
      ),
    };
    if (book === "customers") {
      return [
        name,
        peppolId,
        {
          id: "city",
          accessorFn: (entry) => entry.city,
          header: ({ column }) => <ColumnHeader column={column} title={t`City`} />,
          meta: { label: t`City` },
          cell: ({ row }) => {
            const place = [row.original.city, row.original.country].filter(Boolean).join(" · ");
            return place ? <span className="text-sm text-foreground/80">{place}</span> : <Empty />;
          },
        },
        {
          id: "email",
          accessorFn: (entry) => entry.email,
          header: t`Email`,
          meta: { label: t`Email` },
          enableSorting: false,
          cell: ({ row }) =>
            row.original.email ? (
              <span className="text-sm text-foreground/80">{row.original.email}</span>
            ) : (
              <Empty />
            ),
        },
        created,
      ];
    }
    return [
      name,
      peppolId,
      {
        id: "labels",
        accessorFn: (entry) => (entry.labels ?? []).map((label) => label.name).join(" "),
        header: t`Labels`,
        meta: { label: t`Labels` },
        enableSorting: false,
        cell: ({ row }) => {
          const labels = row.original.labels ?? [];
          if (labels.length === 0) return <Empty />;
          return (
            <div className="flex flex-wrap gap-1">
              {labels.map((label) => (
                <LabelBadge key={label.id} name={label.name} colorHex={label.colorHex} />
              ))}
            </div>
          );
        },
      },
      created,
    ];
  }, [book, t]);

  const table = useReactTable({
    data: data.entries,
    columns,
    getCoreRowModel: getCoreRowModel(),
    state: { pagination: paginationState, sorting: sortingState, columnVisibility },
    onPaginationChange,
    onSortingChange: handleSortingChange,
    onColumnVisibilityChange: setColumnVisibility,
    manualPagination: true,
    manualSorting: true,
    enableMultiSort: false,
    pageCount: data.totalPages,
    rowCount: data.total,
  });

  const formatCount = (value: number) => formatNumber(value, language);
  const summary = [
    t`Your saved customers and suppliers`,
    totals.customers !== null &&
      (totals.customers === 1 ? t`1 customer` : t`${formatCount(totals.customers)} customers`),
    totals.suppliers !== null &&
      (totals.suppliers === 1 ? t`1 supplier` : t`${formatCount(totals.suppliers)} suppliers`),
  ]
    .filter(Boolean)
    .join(" · ");

  const panelContent =
    isNew || openEntry ? (
      <AddressBookPanel
        key={`${book}:${openId}`}
        book={book}
        entry={isNew ? null : openEntry}
        labels={teamLabels}
        onClose={() => closePanel()}
        onSave={handleSave}
        onDelete={canDelete && openEntry ? () => handleDelete(openEntry) : undefined}
        canEdit={canEdit}
        canPickLabels={canReadLabels}
        onDirtyChange={setIsPanelDirty}
      />
    ) : null;

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Legacy` }, { label: t`Customers & suppliers` }]}
      description={summary}
      controls={
        <>
          <AsyncButton variant="outline" onClick={exportCsv} disabled={!teamId}>
            {t`Export CSV`}
          </AsyncButton>
          {canEdit && (
            <Button onClick={() => openPanel(NEW_ENTRY)} disabled={!teamId}>
              {isCustomers ? t`New customer` : t`New supplier`}
            </Button>
          )}
        </>
      }
      aside={<EntityPanel panel={panel}>{panelContent}</EntityPanel>}
    >
      <div className="flex flex-col gap-4">
        <Tabs value={book} onValueChange={(value) => panel.guard(() => switchBook(value as AddressBook))}>
          <div className="-mx-gutter max-md:overflow-x-auto max-md:[scrollbar-width:none]">
            <TabsList variant="line" className="w-max min-w-full justify-start px-gutter">
              {canReadCustomers && (
                <TabsTrigger value="customers" className="font-normal">
                  {t`Customers`}
                  {totals.customers !== null && (
                    <span className="text-xs tabular-nums text-muted-foreground">{formatCount(totals.customers)}</span>
                  )}
                </TabsTrigger>
              )}
              {canReadSuppliers && (
                <TabsTrigger value="suppliers" className="font-normal">
                  {t`Suppliers`}
                  {totals.suppliers !== null && (
                    <span className="text-xs tabular-nums text-muted-foreground">{formatCount(totals.suppliers)}</span>
                  )}
                </TabsTrigger>
              )}
            </TabsList>
          </div>
        </Tabs>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            data-table-search=""
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder={t`Name, VAT or external ID`}
            aria-label={isCustomers ? t`Search customers` : t`Search suppliers`}
            className="w-full sm:w-[250px]"
          />
          <DataTableViewOptions table={table} />
        </div>
        <div className="flex flex-col gap-4">
          <DataTable
            columns={columns}
            table={table}
            arrangement="edge"
            rowProps={(row) => panel.rowProps(row.original.id)}
            keyboardNavigation
            isLoading={isLoading && isShowingOtherBook}
          />
          {!isShowingOtherBook && <DataTablePagination table={table} variant="compact" />}
        </div>
      </div>
    </PageTemplate>
  );
}
