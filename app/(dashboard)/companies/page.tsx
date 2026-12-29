import { RequirePermission } from "@core/components/no-access";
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
import { CopyIdCell } from "@core/components/data-table/copy-id-cell";
import { Button } from "@core/components/ui/button";
import { toast } from "@core/components/ui/sonner";
import { useActiveTeam, useHasPermission } from "@core/hooks/user";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ColumnHeader } from "@core/components/data-table/column-header";
import type { Company } from "@peppol/types/company";
import { DataTableToolbar, type FilterConfig } from "@core/components/data-table/toolbar";
import { DataTablePagination } from "@core/components/data-table/pagination";
import { FilterTabs } from "@core/components/filter-tabs";
import { useTranslation } from "@core/hooks/use-translation";
import { formatNumber } from "@core/lib/number-format";
import { EntityPanel, useEntityPanel } from "@core/components/entity-panel";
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

type CompanyRow = Company & {
  peppolStatus: CompanyPeppolStatus;
  /** The search, as typed, that one of the company's Peppol identifiers matched on the server. */
  identifierMatch: string | null;
};

/** A non-breaking space, which keeps the description's line while the counts load. */
const LOADING_DESCRIPTION = "\u00a0";

/** The shortest search that is also looked up among the companies' Peppol identifiers. */
const MIN_IDENTIFIER_SEARCH = 3;

const normalize = (value: string | null | undefined) => (value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Finds a company by name, ID, city, VAT or enterprise number, also when the
 * number is written as a Peppol ID with its scheme in front (such as
 * 0208:0123456789), or by any of its other Peppol identifiers, which the
 * server looks up.
 */
const companySearch: FilterFn<CompanyRow> = (row, _columnId, value) => {
  const typed = String(value ?? "").trim();
  const query = typed.toLowerCase();
  if (!query) return true;
  const company = row.original;
  if (company.identifierMatch !== null && company.identifierMatch === typed) return true;
  if ([company.name, company.id, company.city].some((value) => (value ?? "").toLowerCase().includes(query))) {
    return true;
  }
  const numbers = [company.vatNumber, company.enterpriseNumber].map(normalize).filter(Boolean);
  const candidates = [normalize(query)];
  const schemeMatch = query.match(/^\s*\d{4}\s*:\s*(.+)$/);
  if (schemeMatch) candidates.push(normalize(schemeMatch[1]));
  return candidates.some((candidate) => candidate.length > 0 && numbers.some((number) => number.includes(candidate)));
};

export default function Page() {
  return (
    <RequirePermission permission="exchange.companies.read">
      <CompaniesPage />
    </RequirePermission>
  );
}

function CompaniesPage() {
  const navigate = useNavigate();
  const { t, language } = useTranslation();
  const regionNames = createRegionNames(language);
  const modeLabel = useCompanyModeLabel();
  const settings = useTeamVerificationSettings();
  const canAddCompanies = useHasPermission("exchange.companies.write");
  const canReadIdentifiers = useHasPermission("exchange.identifiers.read");
  const canReadDocuments = useHasPermission("exchange.documents.read");

  const {
    columnVisibility,
    setColumnVisibility,
    paginationState,
    onPaginationChange,
    columnFilters,
    setColumnFilters,
    updateSearchParams,
  } = useDataTableState({
    tableId: "companies",
    defaultLimit: 10,
    defaultColumnVisibility: { country: false },
    urlFilters: ["country"],
    rememberParams: ["view"],
  });
  const [searchParams] = useSearchParams();
  const view: View = VIEWS.includes(searchParams.get("view") as View) ? (searchParams.get("view") as View) : "all";
  const setView = useCallback(
    (next: View) => {
      updateSearchParams((params) => {
        if (next === "all") params.delete("view");
        else params.set("view", next);
        params.delete("page");
      });
    },
    [updateSearchParams]
  );

  const [companies, setCompanies] = useState<Company[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [globalFilter, setGlobalFilter] = useState("");
  // The companies with a Peppol identifier that matches the search, as the
  // server found them for that search.
  const [identifierMatches, setIdentifierMatches] = useState<{ search: string; ids: Set<string> } | null>(null);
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

  const search = globalFilter.trim();
  useEffect(() => {
    const teamId = activeTeam?.id;
    if (!teamId || search.length < MIN_IDENTIFIER_SEARCH) {
      setIdentifierMatches(null);
      return;
    }
    let cancelled = false;
    const timeout = setTimeout(async () => {
      try {
        const response = await client[":teamId"]["companies"].$get({
          param: { teamId },
          query: { identifier: search },
        });
        const json = await response.json();
        if (cancelled || !json.success || !Array.isArray(json.companies)) return;
        setIdentifierMatches({ search, ids: new Set(json.companies.map((company: { id: string }) => company.id)) });
      } catch (error) {
        console.error("Error searching companies by Peppol identifier:", error);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [activeTeam?.id, search]);

  const rows = useMemo<CompanyRow[]>(
    () =>
      companies.map((company) => ({
        ...company,
        peppolStatus: getCompanyPeppolStatus(company, settings),
        identifierMatch: identifierMatches?.ids.has(company.id) ? identifierMatches.search : null,
      })),
    [companies, settings, identifierMatches]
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

  const allColumns: ColumnDef<CompanyRow>[] = [
    {
      accessorKey: "peppolStatus",
      header: ({ column }) => <ColumnHeader column={column} title={t`Peppol`} />,
      meta: { label: t`Peppol` },
      size: 150,
      cell: ({ row }) => (
        <CompanyPeppolStatusLabel status={row.original.peppolStatus} className="text-sm font-normal whitespace-nowrap" />
      ),
    },
    {
      accessorKey: "name",
      header: ({ column }) => <ColumnHeader column={column} title={t`Company`} />,
      meta: { label: t`Company` },
      cell: ({ row }) => {
        const { city, vatNumber, enterpriseNumber, country } = row.original;
        const number = vatNumber ?? enterpriseNumber;
        return (
          <div className="flex min-w-0 flex-col">
            <Link to={`/companies/${row.original.id}`} className="truncate font-medium hover:underline">
              {row.original.name}
            </Link>
            <span className="truncate text-xs text-muted-foreground">
              {city || (number ? null : country)}
              {city && number && " · "}
              {number && <span className="font-mono">{number}</span>}
            </span>
          </div>
        );
      },
    },
    {
      id: "companyId",
      accessorFn: (company) => company.id,
      header: t`Company ID`,
      meta: { label: t`Company ID` },
      enableSorting: false,
      size: 180,
      cell: ({ row }) => (
        <CopyIdCell value={row.original.id} label={t`Copy company ID`} message={t`Company ID copied to clipboard`} />
      ),
    },
    {
      accessorKey: "enterpriseNumber",
      header: ({ column }) => <ColumnHeader column={column} title={t`Enterprise no.`} />,
      meta: { label: t`Enterprise no.` },
      cell: ({ row }) =>
        row.original.enterpriseNumber ? (
          <span className="font-mono text-sm whitespace-nowrap text-foreground/80">{row.original.enterpriseNumber}</span>
        ) : (
          <span className="text-muted-foreground">—</span>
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
          schemes.length > 0 ? (
            <span className="font-mono text-sm text-foreground/80">{schemes.join(" · ")}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          )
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
      cell: ({ row }) => row.original.country || <span className="text-muted-foreground">—</span>,
    },
    {
      id: "documents",
      header: () => <div className="text-right">{t`Docs · 30d`}</div>,
      meta: { label: t`Documents in the last 30 days` },
      enableSorting: false,
      cell: ({ row }) => {
        const count = documentCounts[row.original.id];
        return (
          <div className="text-right tabular-nums">
            {count === undefined ? <span className="text-muted-foreground">…</span> : formatNumber(count, language)}
          </div>
        );
      },
    },
  ];

  // A column of something the user has no permission for would stay empty
  const columns = allColumns.filter(
    (column) =>
      (column.id !== "schemes" || canReadIdentifiers) && (column.id !== "documents" || canReadDocuments)
  );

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
    onColumnFiltersChange: setColumnFilters,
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
  // A search also finds companies by a Peppol identifier, once the server
  // answered for it; until then the list for the search is not complete.
  const isMatchingIdentifiers = search.length >= MIN_IDENTIFIER_SEARCH && identifierMatches?.search !== search;
  const panel = useEntityPanel({
    filters: JSON.stringify([view, globalFilter, columnFilters]),
    fullPageHref: (id) => `/companies/${id}`,
    param: "company",
    visibleIds:
      isLoading || isMatchingIdentifiers ? null : table.getFilteredRowModel().rows.map((row) => row.original.id),
  });
  const teamId = activeTeam?.id ?? "";
  const { values: identifiersByCompany } = useKeyedLoader(
    (companyId) => getCompanyIdentifiers(teamId, companyId),
    teamId && canReadIdentifiers ? visibleIds : [],
    teamId
  );
  const { values: documentCounts } = useKeyedLoader(
    (companyId) => countCompanyDocuments(teamId, companyId, { from: last30DaysStart().toISOString() }),
    teamId && canReadDocuments ? visibleIds : [],
    teamId
  );

  const filterConfigs: FilterConfig<CompanyRow>[] = [
    {
      id: "view",
      title: t`View`,
      component: (
        <FilterTabs
          value={view}
          onValueChange={setView}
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

  const openCompany = companies.find((company) => company.id === panel.openId);
  const summary = [
    companies.length === 1 ? t`1 company` : t`${companies.length} companies`,
    t`${counts.receiving} receiving on Peppol`,
    ...(counts.attention === 1 ? [t`1 needs attention`] : []),
    ...(counts.attention > 1 ? [t`${counts.attention} need attention`] : []),
  ].join(" · ");

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Companies` }]}
      description={isLoading ? LOADING_DESCRIPTION : summary}
      controls={
        canAddCompanies ? <Button onClick={() => navigate("/companies/new")}>{t`Add company`}</Button> : undefined
      }
      aside={
        <EntityPanel panel={panel}>
          {openCompany && activeTeam && (
            <CompanySidePanel
              teamId={activeTeam.id}
              company={openCompany}
              settings={settings}
              onClose={() => panel.close()}
            />
          )}
        </EntityPanel>
      }
    >
      <DataTableToolbar
        table={table}
        searchPlaceholder={t`Name, city, VAT or Peppol ID`}
        enableGlobalSearch
        filterColumns={filterConfigs}
        isFiltered={view !== "all"}
        // Also clears the filters in the URL, so this last change keeps none of them
        onReset={() =>
          updateSearchParams((params) => {
            for (const id of ["view", "country", "page"]) params.delete(id);
          })
        }
      />
      <DataTable
        columns={columns}
        table={table}
        arrangement="edge"
        rowProps={(row) => panel.rowProps(row.original.id)}
        keyboardNavigation
        isLoading={isLoading}
      />
      {!isLoading && <DataTablePagination table={table} variant="compact" />}
    </PageTemplate>
  );
}
