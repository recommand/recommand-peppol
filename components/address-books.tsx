import { PageTemplate } from "@core/components/page-template";
import { DataTable } from "@core/components/data-table";
import { DataTablePagination } from "@core/components/data-table/pagination";
import { AsyncButton } from "@core/components/async-button";
import { ConfirmDialog } from "@core/components/confirm-dialog";
import { Button } from "@core/components/ui/button";
import { Sheet, SheetContent } from "@core/components/ui/sheet";
import { Input } from "@core/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@core/components/ui/tabs";
import { toast } from "@core/components/ui/sonner";
import { useDataTableState } from "@core/hooks/use-data-table-state";
import { useTranslation } from "@core/hooks/use-translation";
import { useActiveTeam } from "@core/hooks/user";
import { rc } from "@recommand/lib/client";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { AddressBookPanel, type AddressBookEntryInput } from "@peppol/components/address-book-panel";
import type { Customers } from "@peppol/api/customers";
import type { Suppliers } from "@peppol/api/suppliers";
import { type ColumnDef, getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { Loader2, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "react-router-dom";

const customersClient = rc<Customers>("v1");
const suppliersClient = rc<Suppliers>("v1");

export type AddressBook = "customers" | "suppliers";

type Entry = {
  id: string;
  externalId: string | null;
  name: string;
  vatNumber: string | null;
  enterpriseNumber?: string | null;
  peppolAddresses: string[];
  address?: string;
  city?: string;
  postalCode?: string;
  country?: string;
  email?: string | null;
  phone?: string | null;
  labels?: { id: string; name: string }[];
  createdAt: string;
};

type Page = { entries: Entry[]; total: number; totalPages: number };

const EXPORT_PAGE_SIZE = 100;

async function fetchPage(
  book: AddressBook,
  teamId: string,
  query: { page: number; limit: number; search?: string }
): Promise<Page> {
  const response =
    book === "customers"
      ? await customersClient[":teamId"]["customers"].$get({ param: { teamId }, query })
      : await suppliersClient[":teamId"]["suppliers"].$get({ param: { teamId }, query });
  const json = await response.json();
  if (!json.success) throw new Error("Failed to load the address book");
  const rows = ("customers" in json ? json.customers : "suppliers" in json ? json.suppliers : []) as Entry[];
  return {
    entries: rows.map((row) => ({
      ...row,
      peppolAddresses: Array.isArray(row.peppolAddresses) ? row.peppolAddresses : [],
    })),
    // The list endpoints return the total as a string.
    total: Number(json.pagination?.total ?? 0),
    totalPages: Number(json.pagination?.totalPages ?? 0),
  };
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

function Muted({ children }: { children: string }) {
  return <span className="text-xs text-muted-foreground">{children}</span>;
}

const LG_QUERY = "(min-width: 1024px)";
function useIsLargeScreen() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(LG_QUERY);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(LG_QUERY).matches,
    () => true
  );
}

/**
 * The customer and supplier address books on one page, with a tab for each.
 * Entries can be looked up, added, deleted and exported.
 */
export function AddressBooksPage() {
  const { t, language } = useTranslation();
  const activeTeam = useActiveTeam();
  const [searchParams, setSearchParams] = useSearchParams();
  const book: AddressBook = searchParams.get("tab") === "suppliers" ? "suppliers" : "customers";
  const { page, setPage, limit, paginationState, onPaginationChange } = useDataTableState({
    tableId: book,
    defaultLimit: 10,
  });

  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<Page>({ entries: [], total: 0, totalPages: 0 });
  const [isLoading, setIsLoading] = useState(true);
  const [totals, setTotals] = useState<Record<AddressBook, number | null>>({ customers: null, suppliers: null });
  const [isCreating, setIsCreating] = useState(false);
  const isLargeScreen = useIsLargeScreen();

  useEffect(() => {
    const timeout = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timeout);
  }, [search]);

  const fetchEntries = useCallback(async () => {
    if (!activeTeam?.id) {
      setData({ entries: [], total: 0, totalPages: 0 });
      setIsLoading(false);
      return;
    }
    try {
      setData(await fetchPage(book, activeTeam.id, { page, limit, search: query || undefined }));
    } catch (error) {
      console.error("Error fetching address book:", error);
      toast.error(book === "customers" ? t`Failed to load customers` : t`Failed to load suppliers`);
      setData({ entries: [], total: 0, totalPages: 0 });
    } finally {
      setIsLoading(false);
    }
  }, [activeTeam?.id, book, page, limit, query]);

  useEffect(() => {
    setIsLoading(true);
    fetchEntries();
  }, [fetchEntries]);

  const fetchTotals = useCallback(() => {
    if (!activeTeam?.id) return () => {};
    let cancelled = false;
    Promise.all(
      (["customers", "suppliers"] as const).map((name) =>
        fetchPage(name, activeTeam.id, { page: 1, limit: 1 })
          .then((result) => result.total)
          .catch(() => null)
      )
    ).then(([customers, suppliers]) => {
      if (!cancelled) setTotals({ customers, suppliers });
    });
    return () => {
      cancelled = true;
    };
  }, [activeTeam?.id]);

  useEffect(() => fetchTotals(), [fetchTotals]);

  const handleCreate = async (entry: AddressBookEntryInput) => {
    if (!activeTeam?.id) return false;
    try {
      const response =
        book === "customers"
          ? await customersClient[":teamId"]["customers"].$post({ param: { teamId: activeTeam.id }, json: entry })
          : await suppliersClient[":teamId"]["suppliers"].$post({
              param: { teamId: activeTeam.id },
              json: {
                name: entry.name,
                externalId: entry.externalId,
                vatNumber: entry.vatNumber,
                peppolAddresses: entry.peppolAddresses,
              },
            });
      const json = await response.json();
      if (!json.success) {
        toast.error(stringifyActionFailure(json.errors));
        return false;
      }
      toast.success(book === "customers" ? t`Customer created successfully` : t`Supplier created successfully`);
      setIsCreating(false);
      // The newest entry is first on the first page of the unfiltered list.
      setSearch("");
      setQuery("");
      if (page !== 1) setPage(1);
      else if (!query) fetchEntries();
      fetchTotals();
      return true;
    } catch (error) {
      console.error("Error creating address book entry:", error);
      toast.error(book === "customers" ? t`Failed to save customer` : t`Failed to save supplier`);
      return false;
    }
  };

  const handleDelete = useCallback(
    async (entry: Entry) => {
      if (!activeTeam?.id) return;
      try {
        const response =
          book === "customers"
            ? await customersClient[":teamId"]["customers"][":customerId"].$delete({
                param: { teamId: activeTeam.id, customerId: entry.id },
              })
            : await suppliersClient[":teamId"]["suppliers"][":supplierId"].$delete({
                param: { teamId: activeTeam.id, supplierId: entry.id },
              });
        const json = await response.json();
        if (!json.success) {
          toast.error(stringifyActionFailure(json.errors));
          return;
        }
        toast.success(book === "customers" ? t`Customer deleted successfully` : t`Supplier deleted successfully`);
        // Deleting the only entry on a later page leaves that page empty.
        if (data.entries.length === 1 && page > 1) setPage(page - 1);
        else fetchEntries();
        fetchTotals();
      } catch (error) {
        console.error("Error deleting address book entry:", error);
        toast.error(book === "customers" ? t`Failed to delete customer` : t`Failed to delete supplier`);
      }
    },
    [activeTeam?.id, book, data.entries.length, page, setPage, fetchEntries, fetchTotals, t]
  );

  const switchBook = (next: AddressBook) => {
    setIsCreating(false);
    setSearch("");
    setQuery("");
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current);
        params.delete("page");
        if (next === "customers") params.delete("tab");
        else params.set("tab", next);
        return params;
      },
      { replace: true }
    );
  };

  const exportCsv = async () => {
    if (!activeTeam?.id) return;
    try {
      const entries: Entry[] = [];
      for (let current = 1; ; current++) {
        const result = await fetchPage(book, activeTeam.id, { page: current, limit: EXPORT_PAGE_SIZE });
        entries.push(...result.entries);
        if (current >= result.totalPages) break;
      }
      download(`${book}-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(book, entries));
    } catch (error) {
      console.error("Error exporting address book:", error);
      toast.error(t`Failed to export`);
    }
  };

  const formatDate = (value: string) =>
    new Date(value).toLocaleDateString(language, { day: "numeric", month: "short", year: "numeric" });

  const columns = useMemo<ColumnDef<Entry>[]>(() => {
    const name: ColumnDef<Entry> = {
      id: "name",
      header: t`Name`,
      cell: ({ row }) => (
        <div className="flex flex-col gap-0.5">
          <span className="font-medium">{row.original.name}</span>
          {row.original.vatNumber && (
            <span className="font-mono text-micro text-muted-foreground">{row.original.vatNumber}</span>
          )}
        </div>
      ),
    };
    const peppolId: ColumnDef<Entry> = {
      id: "peppolId",
      header: t`Peppol ID`,
      cell: ({ row }) =>
        row.original.peppolAddresses.length > 0 ? (
          <div className="flex flex-col gap-0.5">
            {row.original.peppolAddresses.map((address) => (
              <span key={address} className="font-mono text-xs">
                {address}
              </span>
            ))}
          </div>
        ) : (
          <Muted>{t`No Peppol ID`}</Muted>
        ),
    };
    const created: ColumnDef<Entry> = {
      id: "createdAt",
      header: () => <div className="text-right">{t`Created`}</div>,
      cell: ({ row }) => <div className="text-right text-xs text-foreground/80">{formatDate(row.original.createdAt)}</div>,
    };
    const actions: ColumnDef<Entry> = {
      id: "actions",
      header: () => <span className="sr-only">{t`Actions`}</span>,
      size: 56,
      cell: ({ row }) => (
        <div className="flex justify-end">
          <ConfirmDialog
            title={book === "customers" ? t`Delete customer` : t`Delete supplier`}
            description={
              book === "customers"
                ? t`Are you sure you want to delete customer "${row.original.name}"?`
                : t`Are you sure you want to delete this supplier? This action cannot be undone.`
            }
            confirmButtonText={t`Delete`}
            onConfirm={() => handleDelete(row.original)}
            trigger={
              <Button variant="ghost-destructive" size="icon-sm" title={t`Delete`} aria-label={t`Delete ${row.original.name}`}>
                <Trash2 />
              </Button>
            }
          />
        </div>
      ),
    };
    if (book === "customers") {
      return [
        name,
        peppolId,
        {
          id: "city",
          header: t`City`,
          cell: ({ row }) => {
            const place = [row.original.city, row.original.country].filter(Boolean).join(" · ");
            return place ? <span className="text-xs text-foreground/80">{place}</span> : <Muted>—</Muted>;
          },
        },
        {
          id: "email",
          header: t`Email`,
          cell: ({ row }) =>
            row.original.email ? (
              <span className="text-xs text-foreground/80">{row.original.email}</span>
            ) : (
              <Muted>{t`No email`}</Muted>
            ),
        },
        created,
        actions,
      ];
    }
    return [
      name,
      peppolId,
      {
        id: "labels",
        header: t`Labels`,
        cell: ({ row }) => {
          const labels = row.original.labels ?? [];
          if (labels.length === 0) return <Muted>{t`None`}</Muted>;
          return (
            <div className="flex flex-wrap gap-1">
              {labels.map((label) => (
                <span key={label.id} className="rounded-sm bg-accent px-2 py-0.5 text-xs whitespace-nowrap text-foreground/80">
                  {label.name}
                </span>
              ))}
            </div>
          );
        },
      },
      created,
      actions,
    ];
  }, [book, t, language, handleDelete]);

  const table = useReactTable({
    data: data.entries,
    columns,
    getCoreRowModel: getCoreRowModel(),
    state: { pagination: paginationState },
    onPaginationChange,
    manualPagination: true,
    pageCount: data.totalPages,
    rowCount: data.total,
  });

  const formatCount = (value: number) => value.toLocaleString(language);
  const summary = [
    t`Your saved customers and suppliers`,
    totals.customers !== null && t`${formatCount(totals.customers)} customers`,
    totals.suppliers !== null && t`${formatCount(totals.suppliers)} suppliers`,
  ]
    .filter(Boolean)
    .join(" · ");

  const panel = isCreating ? (
    <AddressBookPanel key={book} book={book} onClose={() => setIsCreating(false)} onCreate={handleCreate} />
  ) : null;

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Legacy` }, { label: t`Customers & suppliers` }]}
      description={summary}
      controls={
        <>
          <AsyncButton variant="outline" onClick={exportCsv} disabled={!activeTeam?.id}>
            {t`Export CSV`}
          </AsyncButton>
          <Button onClick={() => setIsCreating(true)} disabled={!activeTeam?.id}>
            {book === "customers" ? t`New customer` : t`New supplier`}
          </Button>
        </>
      }
      aside={isLargeScreen ? panel : undefined}
    >
      <div className="flex flex-col gap-4">
        <div className="-mx-gutter flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-gutter">
          <Tabs value={book} onValueChange={(value) => switchBook(value as AddressBook)}>
            <TabsList variant="line" className="border-0">
              <TabsTrigger value="customers" className="font-normal">
                {t`Customers`}
                {totals.customers !== null && (
                  <span className="text-micro text-muted-foreground">{formatCount(totals.customers)}</span>
                )}
              </TabsTrigger>
              <TabsTrigger value="suppliers" className="font-normal">
                {t`Suppliers`}
                {totals.suppliers !== null && (
                  <span className="text-micro text-muted-foreground">{formatCount(totals.suppliers)}</span>
                )}
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <Input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder={book === "customers" ? t`Search customers...` : t`Search suppliers...`}
            aria-label={book === "customers" ? t`Search customers...` : t`Search suppliers...`}
            className="w-60"
          />
        </div>
        {isLoading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="-mt-4 flex flex-col gap-4">
            <DataTable columns={columns} table={table} arrangement="edge" />
            <DataTablePagination table={table} variant="compact" />
          </div>
        )}
      </div>
      {!isLargeScreen && (
        <Sheet open={Boolean(panel)} onOpenChange={(open) => !open && setIsCreating(false)}>
          <SheetContent showCloseButton={false} className="overflow-y-auto p-0">
            {panel}
          </SheetContent>
        </Sheet>
      )}
    </PageTemplate>
  );
}
