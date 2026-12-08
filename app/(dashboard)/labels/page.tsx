import { PageTemplate } from "@core/components/page-template";
import { rc } from "@recommand/lib/client";
import type { Labels } from "@peppol/api/labels";
import type { TransmittedDocuments } from "@peppol/api/documents";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { DataTable } from "@core/components/data-table";
import { DataTablePagination } from "@core/components/data-table/pagination";
import {
  type ColumnDef,
  getCoreRowModel,
  getPaginationRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { useDataTableState } from "@core/hooks/use-data-table-state";
import { Button } from "@core/components/ui/button";
import { Input } from "@core/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/components/ui/select";
import { Sheet, SheetContent } from "@core/components/ui/sheet";
import { toast } from "@core/components/ui/sonner";
import { FilterTabs } from "@core/components/filter-tabs";
import { InfoStrip } from "@core/components/info-strip";
import { requestJson } from "@core/components/rules/rules-api";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useActiveTeam } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";
import { Loader2 } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import type { Label, LabelFormData } from "@peppol/types/label";
import { defaultLabelFormData } from "@peppol/types/label";
import { LabelPanel, type LabelRuleUsage } from "@peppol/components/label-panel";
import { useLabelColorPresets } from "@peppol/components/label-form";

const client = rc<Labels>("v1");
const documentsClient = rc<TransmittedDocuments>("peppol");

const TABS = ["all", "external"] as const;
type Tab = (typeof TABS)[number];
const SORTS = ["documents", "name", "created"] as const;
type Sort = (typeof SORTS)[number];

type RuleCondition = { match?: Record<string, { eq?: unknown; in?: unknown[] }> } | null;
type RuleResponse = LabelRuleUsage & { condition: RuleCondition };

/** Whether a rule's condition names the label, by its ID or its external ID. */
function ruleUsesLabel(rule: RuleResponse, label: Label) {
  const match = rule.condition?.match ?? {};
  const names = (field: string, value: string | null) => {
    const operator = match[field];
    if (!operator || value === null) return false;
    return operator.eq === value || (Array.isArray(operator.in) && operator.in.includes(value));
  };
  return names("payload.labelId", label.id) || names("payload.labelExternalId", label.externalId);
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

export default function Page() {
  const { t, language } = useTranslation();
  const activeTeam = useActiveTeam();
  const isLargeScreen = useIsLargeScreen();
  const presets = useLabelColorPresets();
  const defaultColorHex = presets[0]?.hex ?? defaultLabelFormData.colorHex;
  const { paginationState, onPaginationChange } = useDataTableState({
    tableId: "labels",
    defaultLimit: 25,
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const openLabelId = searchParams.get("label");
  const setOpenLabel = useCallback(
    (value: string | null) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (value === null) next.delete("label");
          else next.set("label", value);
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const [labels, setLabels] = useState<Label[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [documentCounts, setDocumentCounts] = useState<Record<string, number>>({});
  const [rules, setRules] = useState<RuleResponse[]>([]);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const [sort, setSort] = useState<Sort>("documents");

  const fetchLabels = useCallback(async () => {
    if (!activeTeam?.id) {
      setLabels([]);
      setIsLoading(false);
      return;
    }
    try {
      const response = await client[":teamId"]["labels"].$get({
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
    } finally {
      setIsLoading(false);
    }
  }, [activeTeam?.id]);

  useEffect(() => {
    fetchLabels();
  }, [fetchLabels]);

  const labelIds = useMemo(() => labels.map((label) => label.id).join(","), [labels]);

  useEffect(() => {
    if (!activeTeam?.id || !labelIds) return;
    let cancelled = false;
    Promise.all(
      labelIds.split(",").map(async (labelId) => {
        try {
          const response = await documentsClient[":teamId"]["documents"].$get({
            param: { teamId: activeTeam.id },
            query: { labelId, page: 1, limit: 1, excludeAttachments: true },
          });
          const json = await response.json();
          return json.success ? ([labelId, json.pagination.total] as const) : null;
        } catch {
          return null;
        }
      })
    ).then((results) => {
      if (cancelled) return;
      setDocumentCounts(Object.fromEntries(results.filter((result) => result !== null)));
    });
    return () => {
      cancelled = true;
    };
  }, [activeTeam?.id, labelIds]);

  useEffect(() => {
    if (!activeTeam?.id) return;
    let cancelled = false;
    requestJson(`/${activeTeam.id}/rules`)
      .then((json) => {
        if (!cancelled && json?.success && Array.isArray(json.rules)) setRules(json.rules);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeTeam?.id]);

  const visibleLabels = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = labels.filter(
      (label) =>
        (tab === "all" || label.externalId) &&
        (!query ||
          label.name.toLowerCase().includes(query) ||
          (label.externalId ?? "").toLowerCase().includes(query))
    );
    const byName = (a: Label, b: Label) => a.name.localeCompare(b.name, language);
    return filtered.sort((a, b) => {
      if (sort === "documents") {
        return (documentCounts[b.id] ?? -1) - (documentCounts[a.id] ?? -1) || byName(a, b);
      }
      if (sort === "created") return b.createdAt.localeCompare(a.createdAt);
      return byName(a, b);
    });
  }, [labels, search, tab, sort, documentCounts, language]);

  const handleSave = async (label: Label | null, data: LabelFormData) => {
    if (!activeTeam?.id) {
      toast.error(t`No active team selected`);
      return false;
    }
    try {
      const response = label
        ? await client[":teamId"]["labels"][":labelId"].$put({
            param: { teamId: activeTeam.id, labelId: label.id },
            json: data,
          })
        : await client[":teamId"]["labels"].$post({
            param: { teamId: activeTeam.id },
            json: data,
          });
      const json = await response.json();
      if (!json.success) {
        toast.error(stringifyActionFailure(json.errors));
        return false;
      }
      const saved = json.label as Label;
      if (label) {
        setLabels((prev) => prev.map((entry) => (entry.id === label.id ? saved : entry)));
        toast.success(t`Label updated successfully`);
      } else {
        setLabels((prev) => [...prev, saved]);
        toast.success(t`Label created successfully`);
        setOpenLabel(saved.id);
      }
      return true;
    } catch (error) {
      console.error("Error saving label:", error);
      toast.error(t`Failed to save label`);
      return false;
    }
  };

  const handleDelete = async (label: Label) => {
    if (!activeTeam?.id) return;
    try {
      const response = await client[":teamId"]["labels"][":labelId"].$delete({
        param: { teamId: activeTeam.id, labelId: label.id },
      });
      const json = await response.json();
      if (!json.success) {
        toast.error(stringifyActionFailure(json.errors));
        return;
      }
      toast.success(t`Label deleted successfully`);
      setLabels((prev) => prev.filter((entry) => entry.id !== label.id));
      setOpenLabel(null);
    } catch (error) {
      console.error("Error deleting label:", error);
      toast.error(t`Failed to delete label`);
    }
  };

  const columns: ColumnDef<Label>[] = [
    {
      id: "name",
      header: t`Label`,
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-2">
          <span className="size-2.5 shrink-0" style={{ backgroundColor: row.original.colorHex }} />
          <span className="truncate font-medium">{row.original.name}</span>
        </div>
      ),
    },
    {
      id: "externalId",
      header: t`External ID`,
      cell: ({ row }) =>
        row.original.externalId ? (
          <span className="font-mono text-xs text-foreground/80">{row.original.externalId}</span>
        ) : (
          <span className="text-xs text-muted-foreground">{t`not set`}</span>
        ),
    },
    {
      id: "documents",
      header: () => <div className="text-right">{t`Documents`}</div>,
      meta: { cellClassName: "text-right" },
      size: 140,
      cell: ({ row }) => {
        const count = documentCounts[row.original.id];
        return (
          <span className="text-xs tabular-nums">
            {count === undefined ? "—" : count.toLocaleString(language)}
          </span>
        );
      },
    },
  ];

  const table = useReactTable({
    data: visibleLabels,
    columns,
    getRowId: (row) => row.id,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    onPaginationChange,
    autoResetPageIndex: false,
    state: { pagination: paginationState },
  });

  const isCreating = openLabelId === "new";
  const openLabel = isCreating ? null : (labels.find((label) => label.id === openLabelId) ?? null);
  const panel =
    isCreating || openLabel ? (
      <LabelPanel
        key={openLabelId}
        label={openLabel}
        defaultColorHex={defaultColorHex}
        documentCount={openLabel ? documentCounts[openLabel.id] : undefined}
        rules={openLabel ? rules.filter((rule) => ruleUsesLabel(rule, openLabel)) : []}
        onClose={() => setOpenLabel(null)}
        onSave={(data) => handleSave(openLabel, data)}
        onDelete={() => (openLabel ? handleDelete(openLabel) : Promise.resolve())}
      />
    ) : null;

  const tabOptions = [
    { value: "all" as const, label: t`All`, count: labels.length },
    {
      value: "external" as const,
      label: t`With external ID`,
      count: labels.filter((label) => label.externalId).length,
    },
  ];
  const sortLabels: Record<Sort, string> = {
    documents: t`documents`,
    name: t`name`,
    created: t`newest`,
  };

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Automation` }, { label: t`Labels` }]}
      description={t`Tag documents for your own workflow · assign them in Console or through the API`}
      buttons={[
        <Button key="new-label" onClick={() => setOpenLabel("new")}>
          {t`New label`}
        </Button>,
      ]}
      aside={isLargeScreen ? panel : undefined}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            onPaginationChange({ pageIndex: 0, pageSize: paginationState.pageSize });
          }}
          placeholder={t`Label name or external ID`}
          className="w-full sm:w-[250px]"
          aria-label={t`Search labels`}
        />
        <FilterTabs
          value={tab}
          onValueChange={(next) => {
            setTab(next);
            onPaginationChange({ pageIndex: 0, pageSize: paginationState.pageSize });
          }}
          options={tabOptions}
        />
        <Select value={sort} onValueChange={(next) => setSort(next as Sort)} items={sortLabels}>
          <SelectTrigger aria-label={t`Sort labels`}>
            <span className="text-muted-foreground">{t`Sort:`}</span>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORTS.map((option) => (
              <SelectItem key={option} value={option}>
                {sortLabels[option]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-8">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <>
          <DataTable
            columns={columns}
            table={table}
            arrangement="edge"
            rowClassName={(row) =>
              cn("cursor-pointer", row.original.id === openLabelId && "bg-active hover:bg-active")
            }
            rowProps={(row) => ({
              onClick: () => setOpenLabel(row.original.id === openLabelId ? null : row.original.id),
            })}
          />
          {visibleLabels.length > paginationState.pageSize && <DataTablePagination table={table} />}
        </>
      )}

      <InfoStrip
        className="mt-4"
        title={t`How labels fit in`}
        items={[
          {
            title: t`Team-wide`,
            description: t`Every company in this team shares the same set of labels.`,
          },
          {
            title: t`Filter documents`,
            description: t`Use them in Documents and in the documents API to build queues.`,
          },
          {
            title: t`Trigger rules`,
            description: t`document.label.assigned and .unassigned can call a webhook or send an email.`,
          },
        ]}
      />

      {!isLargeScreen && (
        <Sheet open={Boolean(panel)} onOpenChange={(open) => !open && setOpenLabel(null)}>
          <SheetContent showCloseButton={false} className="overflow-y-auto p-0">
            {panel}
          </SheetContent>
        </Sheet>
      )}
    </PageTemplate>
  );
}
