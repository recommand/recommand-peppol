import { RequirePermission } from "@core/components/no-access";
import { PageTemplate } from "@core/components/page-template";
import { rc } from "@recommand/lib/client";
import type { Integrations } from "@peppol/api/integrations";
import type { Companies } from "@peppol/api/companies";
import { useEffect, useState, useCallback, useId } from "react";
import { Button } from "@core/components/ui/button";
import { toast } from "@core/components/ui/sonner";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useActiveTeam, usePermissionChecker } from "@core/hooks/user";
import { Loader2, RotateCcw } from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { Section } from "@core/components/section";
import { DateTime } from "@core/components/date-time";
import { Spinner } from "@core/components/ui/spinner";
import { useUnsavedChanges } from "@core/hooks/use-unsaved-changes";
import { DataTable } from "@core/components/data-table";
import { ConfirmDialog } from "@core/components/confirm-dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@core/components/ui/table";
import type { IntegrationState } from "@peppol/types/integration";
import {
  type ColumnDef,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import type { SortingState } from "@tanstack/react-table";
import { useDataTableState } from "@core/hooks/use-data-table-state";
import { DataTablePagination } from "@core/components/data-table/pagination";
import { ColumnHeader } from "@core/components/data-table/column-header";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { getBuiltInIntegration, getIntegrationEventDescription } from "@peppol/utils/integrations";
import BearerAuthentication from "@peppol/components/integrations/authentication/bearer-authentication";
import CapabilitiesConfiguration from "@peppol/components/integrations/capabilities/capabilities-configuration";
import FieldsConfiguration from "@peppol/components/integrations/fields/fields-configuration";
import type { Integration, IntegrationTaskLog } from "@peppol/types/integration";
import { useTranslation } from "@core/hooks/use-translation";

const integrationsClient = rc<Integrations>("peppol");
const companiesClient = rc<Companies>("peppol");

type Company = {
  id: string;
  name: string;
};

/** A log message: one line, and the whole message once opened. */
function MessageCell({ message }: { message: string }) {
  const { t } = useTranslation();
  const [isExpanded, setIsExpanded] = useState(false);
  const id = useId();
  if (!message) return <span className="text-muted-foreground">-</span>;
  return (
    <div className="flex max-w-[300px] flex-col items-start gap-1">
      <button
        type="button"
        aria-expanded={isExpanded}
        aria-controls={id}
        onClick={() => setIsExpanded((current) => !current)}
        className="max-w-full truncate rounded-sm text-left underline decoration-dotted decoration-1 underline-offset-2 hover:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        title={isExpanded ? t`Hide the full message` : t`Show the full message`}
      >
        {message}
      </button>
      {isExpanded && (
        <div id={id} className="text-xs whitespace-pre-wrap break-words text-muted-foreground">
          {message}
        </div>
      )}
    </div>
  );
}

export default function Page() {
  return (
    <RequirePermission permission="exchange.integrations.read">
      <IntegrationDetailPage />
    </RequirePermission>
  );
}

function IntegrationDetailPage() {
  const { t } = useTranslation();
  const { companyId, id } = useParams<{ companyId: string; id: string }>();
  const navigate = useNavigate();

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
    tableId: `integration-${id}-task-logs`,
    defaultLimit: 10,
  });

  const [integration, setIntegration] = useState<Integration | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [taskLogs, setTaskLogs] = useState<IntegrationTaskLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);
  const [totalPages, setTotalPages] = useState(0);
  const [sorting, setSorting] = useState<SortingState>([]);
  // The configuration as it was last loaded or saved, to tell whether there are changes to save.
  const [savedConfiguration, setSavedConfiguration] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const activeTeam = useActiveTeam();
  const hasPermission = usePermissionChecker();
  const canEdit = hasPermission("exchange.integrations.write");
  const canDelete = hasPermission("exchange.integrations.delete");
  const isDirty = integration !== null && savedConfiguration !== null && JSON.stringify(integration.configuration ?? null) !== savedConfiguration;
  // Paging through the task logs changes the query string; only leaving the page drops the changes.
  const { runUnguarded, prompt } = useUnsavedChanges(isDirty, {
    shouldBlock: (current, next) => current.pathname !== next.pathname,
  });

  const fetchIntegration = useCallback(async () => {
    if (!id || !activeTeam?.id) return;

    try {
      setIsLoading(true);
      const response = await integrationsClient[":teamId"]["integrations"][":integrationId"].$get({
        param: {
          teamId: activeTeam.id,
          integrationId: id,
        },
      });
      const json = await response.json();

      if (!json.success) {
        toast.error(stringifyActionFailure(json.errors));
        navigate("/companies");
        return;
      }

      const integrationData = json.integration as Integration;
      
      if (companyId && integrationData.companyId !== companyId) {
        toast.error(t`Integration does not belong to this company`);
        navigate("/companies");
        return;
      }
      
      setIntegration(integrationData);
      setSavedConfiguration(JSON.stringify(integrationData.configuration ?? null));

      const companyResponse = await companiesClient[":teamId"]["companies"][":companyId"].$get({
        param: {
          teamId: activeTeam.id,
          companyId: integrationData.companyId,
        },
      });
      const companyJson = await companyResponse.json();

      if (!companyJson.success) {
        toast.error(t`Failed to load company`);
        navigate("/companies");
        return;
      }

      setCompany(companyJson.company as Company);
    } catch (error) {
      console.error("Error fetching integration:", error);
      toast.error(t`Failed to load integration`);
      navigate("/companies");
    } finally {
      setIsLoading(false);
    }
  }, [id, activeTeam?.id, navigate]);

  const fetchTaskLogs = useCallback(async () => {
    if (!id || !activeTeam?.id) return;

    try {
      setIsLoadingLogs(true);
      const response = await integrationsClient[":teamId"]["integrations"][":integrationId"]["task-logs"].$get({
        param: {
          teamId: activeTeam.id,
          integrationId: id,
        },
        query: {
          page,
          limit,
        },
      });
      const json = await response.json();

      if (!json.success) {
        toast.error(stringifyActionFailure(json.errors));
        return;
      }

      setTaskLogs(json.logs || []);
      setTotalPages(json.pagination?.totalPages || 0);
    } catch (error) {
      console.error("Error fetching task logs:", error);
      toast.error(t`Failed to load task logs`);
    } finally {
      setIsLoadingLogs(false);
    }
  }, [id, activeTeam?.id, page, limit]);

  useEffect(() => {
    if (id && activeTeam?.id) {
      fetchIntegration();
    }
  }, [id, activeTeam?.id, fetchIntegration]);

  useEffect(() => {
    if (id && activeTeam?.id) {
      fetchTaskLogs();
    }
  }, [id, activeTeam?.id, page, limit, fetchTaskLogs]);

  const handleSaveIntegration = useCallback(async () => {
    if (!id || !activeTeam?.id || !integration) return;

    if (!integration.configuration) {
      toast.error(t`Integration configuration is required. Please configure the integration first.`);
      return;
    }

    try {
      setIsSaving(true);
      const response = await integrationsClient[":teamId"]["integrations"][":integrationId"].$put({
        param: {
          teamId: activeTeam.id,
          integrationId: id,
        },
        json: {
          companyId: integration.companyId,
          configuration: integration.configuration,
        },
      });

      const json = await response.json();

      if (!json.success) {
        throw new Error(stringifyActionFailure(json.errors));
      }

      const updatedIntegration = json.integration as Integration;
      setIntegration(updatedIntegration);
      setSavedConfiguration(JSON.stringify(updatedIntegration.configuration ?? null));
      toast.success(t`Integration updated successfully`);
    } catch (error) {
      console.error("Error updating integration:", error);
      toast.error(t`Failed to update integration: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setIsSaving(false);
    }
  }, [id, activeTeam?.id, integration, t]);

  const handleDeleteIntegration = async () => {
    if (!id || !activeTeam?.id) return false;

    const response = await integrationsClient[":teamId"]["integrations"][":integrationId"].$delete({
      param: {
        teamId: activeTeam.id,
        integrationId: id,
      },
    });

    const json = await response.json();

    if (!json.success) {
      throw new Error(stringifyActionFailure(json.errors));
    }

    toast.success(t`Integration deleted successfully`);
    runUnguarded(() => navigate(`/companies/${company?.id ?? ""}?tab=integrations`));
  };

  const handleResetState = async () => {
    if (!id || !activeTeam?.id) return false;

    const response = await integrationsClient[":teamId"]["integrations"][":integrationId"]["reset-state"].$post({
      param: {
        teamId: activeTeam.id,
        integrationId: id,
      },
    });

    const json = await response.json();

    if (!json.success) {
      throw new Error(stringifyActionFailure(json.errors));
    }

    toast.success(t`Integration state reset successfully`);
    await fetchIntegration();
  };

  const columns: ColumnDef<IntegrationTaskLog>[] = [
    {
      accessorKey: "event",
      header: ({ column }) => <ColumnHeader column={column} title={t`Event`} />,
      cell: ({ row }) => {
        const event = row.getValue("event") as string;
        const eventDescription = getIntegrationEventDescription(event);
        const eventName = eventDescription?.title ? t(eventDescription.title) : event;
        return (
          <div className="font-medium">{eventName}</div>
        );
      },
    },
    {
      accessorKey: "task",
      header: ({ column }) => <ColumnHeader column={column} title={t`Task`} />,
      cell: ({ row }) => (
        <div className="max-w-[200px] truncate">{row.getValue("task")}</div>
      ),
    },
    {
      accessorKey: "success",
      header: ({ column }) => <ColumnHeader column={column} title={t`Status`} />,
      cell: ({ row }) => {
        const success = row.getValue("success") as boolean;
        return (
          <StatusLabel tone={success ? "positive" : "attention"} className="text-sm font-normal whitespace-nowrap">
            {success ? t`Success` : t`Failed`}
          </StatusLabel>
        );
      },
    },
    {
      accessorKey: "message",
      header: ({ column }) => <ColumnHeader column={column} title={t`Message`} />,
      cell: ({ row }) => {
        const message = row.getValue("message") as string;
        return <MessageCell message={message} />;
      },
    },
    {
      accessorKey: "context",
      header: ({ column }) => <ColumnHeader column={column} title={t`Context`} />,
      cell: ({ row }) => {
        const context = row.getValue("context") as string;
        return (
          <div className="max-w-[200px] truncate text-muted-foreground">
            {context || "-"}
          </div>
        );
      },
    },
    {
      accessorKey: "createdAt",
      header: ({ column }) => <ColumnHeader column={column} title={t`Created`} />,
      cell: ({ row }) => (
        <DateTime value={row.getValue("createdAt") as string} format="dateTime" className="whitespace-nowrap" />
      ),
    },
  ];

  const table = useReactTable({
    data: taskLogs,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    state: {
      sorting,
      columnFilters,
      columnVisibility,
      pagination: paginationState,
    },
    onPaginationChange,
    pageCount: totalPages,
    manualPagination: true,
    manualFiltering: true,
  });

  if (isLoading) {
    return (
      <PageTemplate
        breadcrumbs={[
          { label: t`Companies`, href: "/companies" },
          { label: t`Loading...` },
        ]}
        description={t`Loading integration details...`}
      >
        <div className="flex items-center justify-center h-96">
          <div className="text-center">
            <Loader2 className="h-8 w-8 mx-auto mb-4 animate-spin" />
            <div className="text-lg">{t`Loading integration details...`}</div>
          </div>
        </div>
      </PageTemplate>
    );
  }

  if (!integration || !company) {
    return (
      <PageTemplate
        breadcrumbs={[
          { label: t`Companies`, href: "/companies" },
          { label: t`Not found` },
        ]}
        description={t`Integration not found`}
      >
        <div className="flex items-center justify-center h-96">
          <div className="text-center">
            <div className="text-lg mb-4">{t`Integration not found`}</div>
            <Button onClick={() => navigate("/companies")}>
              {t`Back to companies`}
            </Button>
          </div>
        </div>
      </PageTemplate>
    );
  }

  const integrationName = t(integration.manifest.name);

  return (
    <PageTemplate
      breadcrumbs={[
        { label: t`Companies`, href: "/companies" },
        { label: company.name, href: `/companies/${company.id}?tab=integrations` },
        { label: integrationName },
      ]}
      description={
        getBuiltInIntegration(integration.manifest.url)?.description
          ? t(getBuiltInIntegration(integration.manifest.url)!.description)
          : ""
      }
      controls={
        <>
          {canDelete && (
            <ConfirmDialog
              title={t`Delete integration`}
              description={t`${integrationName} stops processing documents for this company. Its configuration and state are deleted.`}
              confirmButtonText={t`Delete integration`}
              onConfirm={handleDeleteIntegration}
              trigger={<Button variant="destructive">{t`Delete`}</Button>}
            />
          )}
          {canEdit && (
            <Button onClick={handleSaveIntegration} disabled={isSaving}>
              {isSaving && <Spinner aria-hidden />}
              {t`Save integration`}
            </Button>
          )}
        </>
      }
    >
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          {canEdit && (
            <Section title={t`Authentication`} description={t`Configure authentication settings`}>
              <BearerAuthentication integration={integration} onChange={setIntegration} />
            </Section>
          )}

          <Section title={t`Configuration`} description={canEdit ? t`Make configuration changes to the integration` : undefined}>
            <fieldset className="flex min-w-0 flex-col gap-4" disabled={!canEdit}>
              <FieldsConfiguration integration={integration} onChange={setIntegration} />
            </fieldset>
          </Section>

          <Section title={t`Capabilities`} description={canEdit ? t`Enable or disable integration capabilities` : undefined}>
            <CapabilitiesConfiguration integration={integration} onChange={setIntegration} isReadOnly={!canEdit} />
          </Section>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Section title={t`Task logs`} description={t`Recent integration task execution logs`}>
            {isLoadingLogs ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="size-6 animate-spin text-muted-foreground" />
              </div>
            ) : taskLogs.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t`No task logs yet.`}</p>
            ) : (
              <div className="flex flex-col gap-4">
                <DataTable columns={columns} table={table} />
                <DataTablePagination table={table} />
              </div>
            )}
          </Section>

          <Section
            title={t`Integration state`}
            description={canEdit ? t`View and manage integration state` : undefined}
            action={
              canEdit && (
                <ConfirmDialog
                  title={t`Reset integration state`}
                  description={t`All state data the integration has stored is cleared. It starts again as if it were new.`}
                  confirmButtonText={t`Reset state`}
                  onConfirm={handleResetState}
                  trigger={
                    <Button variant="outline" size="sm">
                      <RotateCcw />
                      {t`Reset state`}
                    </Button>
                  }
                />
              )
            }
          >
            {integration.state && typeof integration.state === "object" && Object.keys(integration.state as IntegrationState).length > 0 ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t`Key`}</TableHead>
                    <TableHead>{t`Value`}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {Object.entries(integration.state as IntegrationState).map(([key, value]) => (
                    <TableRow key={key}>
                      <TableCell className="font-mono text-sm">{key}</TableCell>
                      <TableCell className="font-mono text-sm break-all">{value}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p className="text-sm text-muted-foreground">{t`No state data yet.`}</p>
            )}
          </Section>
        </div>
      </div>
      {prompt}
    </PageTemplate>
  );
}
