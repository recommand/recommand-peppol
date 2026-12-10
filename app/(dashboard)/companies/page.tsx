import { PageTemplate } from "@core/components/page-template";
import { rc } from "@recommand/lib/client";
import type { Companies } from "@peppol/api/companies";
import { useCallback, useEffect, useMemo, useState } from "react";
import { DataTable } from "@core/components/data-table";
import {
  type ColumnDef,
  type FilterFn,
  getCoreRowModel,
  getFacetedRowModel,
  getFacetedUniqueValues,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import type { SortingState } from "@tanstack/react-table";
import { useDataTableState } from "@core/hooks/use-data-table-state";
import { Button } from "@core/components/ui/button";
import { toast } from "@core/components/ui/sonner";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useActiveTeam } from "@core/hooks/user";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { ColumnHeader } from "@core/components/data-table/column-header";
import type { Company } from "@peppol/types/company";
import { DataTableToolbar, type FilterConfig } from "@core/components/data-table/toolbar";
import { DataTablePagination } from "@core/components/data-table/pagination";
import { FilterTabs } from "@core/components/filter-tabs";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";
import { COUNTRIES } from "@peppol/utils/countries";
import { createRegionNames, regionDisplayName, sortByRegionDisplayName } from "@core/lib/regions";
import {
  CompanyPeppolStatusLabel,
  getCompanyPeppolStatus,
  useCompanyModeLabel,
  useTeamVerificationSettings,
  type CompanyPeppolStatus,
} from "@peppol/components/companies/peppol-status";
import {
  countCompanyDocuments,
  getCompanyIdentifiers,
  last30DaysStart,
  useKeyedLoader,
} from "@peppol/components/companies/company-data";
import { CompanySidePanel } from "@peppol/components/companies/company-side-panel";

const client = rc<Companies>("peppol");

const VIEWS = ["all", "receiving", "attention"] as const;
type View = (typeof VIEWS)[number];

type CompanyRow = Company & { peppolStatus: CompanyPeppolStatus };

/** Clicks on the controls inside a row do not open the company. */
function isInteractiveTarget(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest("button, a, input, label, [role=checkbox], [role=dialog]"));
}

const normalize = (value: string | null | undefined) => (value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Finds a company by name, ID, VAT or enterprise number, also when the number
 * is written as a Peppol ID with its scheme in front (such as 0208:0123456789).
 */
const companySearch: FilterFn<CompanyRow> = (row, _columnId, value) => {
  const query = String(value ?? "").trim().toLowerCase();
  if (!query) return true;
  const company = row.original;
  if (company.name.toLowerCase().includes(query) || company.id.toLowerCase().includes(query)) return true;
  const numbers = [company.vatNumber, company.enterpriseNumber].map(normalize).filter(Boolean);
  const candidates = [normalize(query)];
  const schemeMatch = query.match(/^\s*\d{4}\s*:\s*(.+)$/);
  if (schemeMatch) candidates.push(normalize(schemeMatch[1]));
  return candidates.some((candidate) => candidate.length > 0 && numbers.some((number) => number.includes(candidate)));
};

export default function Page() {
  const navigate = useNavigate();
  const { t, language } = useTranslation();
  const regionNames = createRegionNames(language);
  const modeLabel = useCompanyModeLabel();
  const settings = useTeamVerificationSettings();

  const { columnVisibility, setColumnVisibility, paginationState, onPaginationChange } = useDataTableState({
    tableId: "companies",
    defaultLimit: 10,
    defaultColumnVisibility: { country: false },
  });
  const [searchParams, setSearchParams] = useSearchParams();
  const view: View = VIEWS.includes(searchParams.get("view") as View) ? (searchParams.get("view") as View) : "all";
  const openCompanyId = searchParams.get("company");
  const setSearchParam = useCallback(
    (key: string, value: string | null) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (value === null) next.delete(key);
          else next.set(key, value);
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const [companies, setCompanies] = useState<Company[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [globalFilter, setGlobalFilter] = useState("");
  const [columnFilters, setColumnFilters] = useState<{ id: string; value: unknown }[]>([]);
  const activeTeam = useActiveTeam();

  const fetchCompanies = useCallback(async () => {
    if (!activeTeam?.id) {
      setCompanies([]);
      setIsLoading(false);
      return;
    }

    try {
      const response = await client[":teamId"]["companies"].$get({
        param: { teamId: activeTeam.id },
        query: {},
      });
      const json = await response.json();

      if (!json.success || !Array.isArray(json.companies)) {
        toast.error(t`Failed to load companies`);
        setCompanies([]);
      } else {
        setCompanies(json.companies);
      }
    } catch (error) {
      console.error("Error fetching companies:", error);
      toast.error(t`Failed to load companies`);
      setCompanies([]);
    } finally {
      setIsLoading(false);
    }
  }, [activeTeam?.id]);

  useEffect(() => {
    fetchCompanies();
  }, [fetchCompanies]);

  const handleDeleteCompany = async (id: string) => {
    if (!activeTeam?.id) return;
    try {
      const response = await client[":teamId"]["companies"][":companyId"].$delete({
        param: { teamId: activeTeam.id, companyId: id },
      });
      const json = await response.json();
      if (!json.success) {
        toast.error(stringifyActionFailure(json.errors));
        return;
      }
      toast.success(t`Company deleted successfully`);
      if (openCompanyId === id) setSearchParam("company", null);
      fetchCompanies();
    } catch (error) {
      console.error("Error deleting company:", error);
      toast.error(t`Failed to delete company`);
    }
  };

  const rows = useMemo<CompanyRow[]>(
    () => companies.map((company) => ({ ...company, peppolStatus: getCompanyPeppolStatus(company, settings) })),
    [companies, settings]
  );
  const counts = useMemo(
    () => ({
      all: rows.length,
      receiving: rows.filter((row) => row.peppolStatus === "receiving").length,
      attention: rows.filter((row) => row.peppolStatus === "unverified").length,
    }),
    [rows]
  );
  const viewRows = useMemo(
    () =>
      view === "receiving"
        ? rows.filter((row) => row.peppolStatus === "receiving")
        : view === "attention"
          ? rows.filter((row) => row.peppolStatus === "unverified")
          : rows,
    [rows, view]
  );

  const countryOptions = useMemo(() => {
    const present = new Set(companies.map((company) => company.country));
    return sortByRegionDisplayName(
      COUNTRIES.filter((country) => present.has(country.code as Company["country"])),
      regionNames
    ).map((country) => ({
      value: country.code,
      label: `${country.flag} ${regionDisplayName(regionNames, country.code, country.name)}`,
    }));
  }, [companies, language]);

  const columns: ColumnDef<CompanyRow>[] = [
    {
      accessorKey: "peppolStatus",
      header: ({ column }) => <ColumnHeader column={column} title={t`Peppol`} />,
      meta: { label: t`Peppol` },
      size: 150,
      cell: ({ row }) => <CompanyPeppolStatusLabel status={row.original.peppolStatus} />,
    },
    {
      accessorKey: "name",
      header: ({ column }) => <ColumnHeader column={column} title={t`Company`} />,
      meta: { label: t`Company` },
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col">
          <Link to={`/companies/${row.original.id}`} className="truncate font-medium hover:underline">
            {row.original.name}
          </Link>
          <span className="truncate font-mono text-xs text-muted-foreground">
            {row.original.vatNumber ?? row.original.enterpriseNumber ?? row.original.country}
          </span>
        </div>
      ),
    },
    {
      id: "schemes",
      header: t`Schemes`,
      meta: { label: t`Schemes` },
      enableSorting: false,
      cell: ({ row }) => {
        const identifiers = identifiersByCompany[row.original.id];
        if (identifiers === undefined) return <span className="text-muted-foreground">…</span>;
        const schemes = [...new Set(identifiers.map((identifier) => identifier.scheme))];
        return (
          <span className="font-mono text-xs text-foreground/80">{schemes.length > 0 ? schemes.join(" · ") : "—"}</span>
        );
      },
    },
    {
      id: "mode",
      accessorFn: (company) => (company.isSmpRecipient ? "receive" : "send"),
      header: ({ column }) => <ColumnHeader column={column} title={t`Mode`} />,
      meta: { label: t`Mode` },
      cell: ({ row }) => <span className="text-foreground/80">{modeLabel(row.original)}</span>,
    },
    {
      accessorKey: "country",
      header: ({ column }) => <ColumnHeader column={column} title={t`Country`} />,
      meta: { label: t`Country` },
      filterFn: (row, columnId, value: string[]) => value.length === 0 || value.includes(row.getValue(columnId)),
      cell: ({ row }) => row.original.country,
    },
    {
      id: "documents",
      header: () => <div className="text-right">{t`Docs · 30d`}</div>,
      meta: { label: t`Documents in the last 30 days` },
      enableSorting: false,
      cell: ({ row }) => {
        const count = documentCounts[row.original.id];
        return (
          <div className="text-right text-xs tabular-nums">
            {count === undefined ? <span className="text-muted-foreground">…</span> : count.toLocaleString(language)}
          </div>
        );
      },
    },
  ];

  const table = useReactTable({
    data: viewRows,
    columns,
    getRowId: (row) => row.id,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getFacetedRowModel: getFacetedRowModel(),
    getFacetedUniqueValues: getFacetedUniqueValues(),
    globalFilterFn: companySearch,
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
    onColumnFiltersChange: setColumnFilters as never,
    onPaginationChange,
    state: {
      sorting,
      globalFilter,
      columnFilters,
      columnVisibility,
      pagination: paginationState,
    },
    onGlobalFilterChange: setGlobalFilter,
  });

  const visibleIds = table.getRowModel().rows.map((row) => row.original.id);
  const teamId = activeTeam?.id ?? "";
  const { values: identifiersByCompany } = useKeyedLoader(
    (companyId) => getCompanyIdentifiers(teamId, companyId),
    teamId ? visibleIds : [],
    teamId
  );
  const { values: documentCounts } = useKeyedLoader(
    (companyId) => countCompanyDocuments(teamId, companyId, { from: last30DaysStart().toISOString() }),
    teamId ? visibleIds : [],
    teamId
  );

  const filterConfigs: FilterConfig<CompanyRow>[] = [
    {
      id: "view",
      title: t`View`,
      component: (
        <FilterTabs
          value={view}
          onValueChange={(next) => {
            setSearchParam("view", next === "all" ? null : next);
            onPaginationChange({ pageIndex: 0, pageSize: paginationState.pageSize });
          }}
          options={[
            { value: "all", label: t`All`, count: counts.all },
            { value: "receiving", label: t`Receiving`, count: counts.receiving },
            { value: "attention", label: t`Needs attention`, count: counts.attention, attention: true },
          ]}
        />
      ),
    },
    ...(countryOptions.length > 0 ? [{ id: "country", title: t`Country`, options: countryOptions }] : []),
  ];

  const openCompany = companies.find((company) => company.id === openCompanyId);
  const summary = [
    companies.length === 1 ? t`1 company` : t`${companies.length} companies`,
    t`${counts.receiving} receiving on Peppol`,
    ...(counts.attention > 0 ? [t`${counts.attention} need attention`] : []),
  ].join(" · ");

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Companies` }]}
      description={isLoading ? t`Add all companies for which you want to send or receive Peppol documents.` : summary}
      controls={<Button onClick={() => navigate("/companies/new")}>{t`Add company`}</Button>}
      aside={
        openCompany &&
        activeTeam && (
          <CompanySidePanel
            teamId={activeTeam.id}
            company={openCompany}
            settings={settings}
            onClose={() => setSearchParam("company", null)}
            onDelete={() => handleDeleteCompany(openCompany.id)}
          />
        )
      }
    >
      {isLoading ? (
        <div className="flex items-center justify-center py-8">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <>
          <DataTableToolbar
            table={table}
            searchPlaceholder={t`Name, VAT or Peppol ID`}
            enableGlobalSearch
            filterColumns={filterConfigs}
          />
          <DataTable
            columns={columns}
            table={table}
            arrangement="edge"
            rowClassName={(row) =>
              cn("cursor-pointer", row.original.id === openCompanyId && "bg-active hover:bg-active")
            }
            rowProps={(row) => ({
              onClick: (event) => {
                if (isInteractiveTarget(event.target)) return;
                if (!window.matchMedia("(min-width: 1024px)").matches) {
                  navigate(`/companies/${row.original.id}`);
                  return;
                }
                setSearchParam("company", row.original.id === openCompanyId ? null : row.original.id);
              },
            })}
          />
          <DataTablePagination table={table} variant="compact" />
        </>
      )}
    </PageTemplate>
  );
}
