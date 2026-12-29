import { RequirePermission } from "@core/components/no-access";
import { PageTemplate } from "@core/components/page-template";
import { rc } from "@recommand/lib/client";
import type { Labels } from "@peppol/api/labels";
import type { TransmittedDocuments } from "@peppol/api/documents";
import { useCallback, useEffect, useMemo, useState } from "react";
import { DataTable } from "@core/components/data-table";
import { DataTablePagination } from "@core/components/data-table/pagination";
import {
  type ColumnDef,
  getCoreRowModel,
  getPaginationRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { useDataTableState } from "@core/hooks/use-data-table-state";
import { CopyIdCell } from "@core/components/data-table/copy-id-cell";
import { Button } from "@core/components/ui/button";
import { Input } from "@core/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/components/ui/select";
import { toast } from "@core/components/ui/sonner";
import { EntityPanel, useEntityPanel } from "@core/components/entity-panel";
import { FilterTabs } from "@core/components/filter-tabs";
import { InfoStrip } from "@core/components/info-strip";
import { requestJson } from "@core/components/rules/rules-api";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useActiveTeam, usePermissionChecker } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import { formatNumber } from "@core/lib/number-format";
import { cn } from "@core/lib/utils";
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

export default function Page() {
  return (
    <RequirePermission permission="exchange.labels.read">
      <LabelsPage />
    </RequirePermission>
  );
}

function LabelsPage() {
  const { t, language } = useTranslation();
  const activeTeam = useActiveTeam();
  const hasPermission = usePermissionChecker();
  const canEdit = hasPermission("exchange.labels.write");
  const canDelete = hasPermission("exchange.labels.delete");
  const canReadDocuments = hasPermission("exchange.documents.read");
  const canReadRules = hasPermission("core.rules.read");
  const presets = useLabelColorPresets();
  const defaultColorHex = presets[0]?.hex ?? defaultLabelFormData.colorHex;
  const { paginationState, onPaginationChange } = useDataTableState({
    tableId: "labels",
    defaultLimit: 25,
  });

  const [isPanelDirty, setIsPanelDirty] = useState(false);
  // A label just created, to open once its panel no longer counts as changed.
  const [createdLabelId, setCreatedLabelId] = useState<string | null>(null);
  // The last label created here, which stays open even when the search leaves it out.
  const [lastCreatedId, setLastCreatedId] = useState<string | null>(null);
  const [labels, setLabels] = useState<Label[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [documentCounts, setDocumentCounts] = useState<Record<string, number>>({});
  const [rules, setRules] = useState<RuleResponse[]>([]);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const [sort, setSort] = useState<Sort>("documents");

  const visibleLabels = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = labels.filter(
      (label) =>
        (tab === "all" || label.externalId) &&
        (!query ||
          [label.name, label.id, label.externalId].some((value) => (value ?? "").toLowerCase().includes(query)))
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

  const panel = useEntityPanel({
    filters: JSON.stringify([tab, search]),
    isDirty: isPanelDirty,
    param: "label",
    // The form for a new label, and the label it created, stay open whatever the list shows
    visibleIds: isLoading
      ? null
      : ["new", ...(lastCreatedId ? [lastCreatedId] : []), ...visibleLabels.map((label) => label.id)],
  });
  const openLabelId = panel.openId;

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

  const { open: openPanel } = panel;
  useEffect(() => {
    if (!createdLabelId || isPanelDirty) return;
    setCreatedLabelId(null);
    openPanel(createdLabelId);
  }, [createdLabelId, isPanelDirty, openPanel]);

  const labelIds = useMemo(() => labels.map((label) => label.id).join(","), [labels]);

  useEffect(() => {
    if (!activeTeam?.id || !labelIds || !canReadDocuments) return;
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
  }, [activeTeam?.id, labelIds, canReadDocuments]);

  useEffect(() => {
    if (!activeTeam?.id || !canReadRules) return;
    let cancelled = false;
    requestJson(`/${activeTeam.id}/rules`)
      .then((json) => {
        if (!cancelled && json?.success && Array.isArray(json.rules)) setRules(json.rules);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeTeam?.id, canReadRules]);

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
        setCreatedLabelId(saved.id);
        setLastCreatedId(saved.id);
      }
      return true;
    } catch (error) {
      console.error("Error saving label:", error);
      toast.error(t`Failed to save label`);
      return false;
    }
  };

  // Throws when the label is not deleted, so the confirmation shows why.
  const handleDelete = async (label: Label) => {
    if (!activeTeam?.id) throw new Error(t`No active team selected`);
    const response = await client[":teamId"]["labels"][":labelId"]
      .$delete({ param: { teamId: activeTeam.id, labelId: label.id } })
      .catch((error) => {
        console.error("Error deleting label:", error);
        throw new Error(t`Failed to delete label`);
      });
    const json = await response.json();
    if (!json.success) throw new Error(stringifyActionFailure(json.errors));
    toast.success(t`Label deleted successfully`);
    panel.close({ force: true });
    setLabels((prev) => prev.filter((entry) => entry.id !== label.id));
  };

  const allColumns: ColumnDef<Label>[] = [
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
      id: "labelId",
      header: t`Label ID`,
      size: 180,
      cell: ({ row }) => (
        <CopyIdCell value={row.original.id} label={t`Copy label ID`} message={t`Label ID copied to clipboard`} />
      ),
    },
    {
      id: "externalId",
      header: t`External ID`,
      cell: ({ row }) =>
        row.original.externalId ? (
          <span className="font-mono text-sm text-foreground/80">{row.original.externalId}</span>
        ) : (
          <span className="text-sm text-muted-foreground">—</span>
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
          <span className={cn("text-sm tabular-nums", count === undefined && "text-muted-foreground")}>
            {count === undefined ? "—" : formatNumber(count, language)}
          </span>
        );
      },
    },
  ];

  const columns = allColumns.filter((column) => column.id !== "documents" || canReadDocuments);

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

  const isCreating = canEdit && openLabelId === "new";
  const openLabel = isCreating ? null : (labels.find((label) => label.id === openLabelId) ?? null);
  const panelContent =
    isCreating || openLabel ? (
      <LabelPanel
        key={openLabelId}
        label={openLabel}
        defaultColorHex={defaultColorHex}
        documentCount={openLabel ? documentCounts[openLabel.id] : undefined}
        rules={!canReadRules ? null : openLabel ? rules.filter((rule) => ruleUsesLabel(rule, openLabel)) : []}
        showsDocumentCount={canReadDocuments}
        canEdit={canEdit}
        onClose={() => panel.close()}
        onSave={(data) => handleSave(openLabel, data)}
        onDelete={canDelete && openLabel ? () => handleDelete(openLabel) : undefined}
        onDirtyChange={setIsPanelDirty}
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
      controls={canEdit ? <Button onClick={() => panel.open("new")}>{t`New label`}</Button> : undefined}
      aside={<EntityPanel panel={panel}>{panelContent}</EntityPanel>}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input
          data-table-search=""
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            onPaginationChange({ pageIndex: 0, pageSize: paginationState.pageSize });
          }}
          placeholder={t`Label name, ID or external ID`}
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

      <DataTable
        columns={columns}
        table={table}
        arrangement="edge"
        rowProps={(row) => panel.rowProps(row.original.id)}
        keyboardNavigation
        isLoading={isLoading}
      />
      {!isLoading && visibleLabels.length > paginationState.pageSize && (
        <DataTablePagination table={table} variant="compact" />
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

    </PageTemplate>
  );
}
