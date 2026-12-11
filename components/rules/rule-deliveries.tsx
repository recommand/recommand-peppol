import { AsyncButton } from '@core/components/async-button';
import { DataTable } from '@core/components/data-table';
import { DataTablePagination } from '@core/components/data-table/pagination';
import { DateTime } from '@core/components/date-time';
import type {
  EventTypeDto,
  RuleDeliveriesPageDto,
  RuleDeliveryDto,
  RuleDto,
} from '@core/components/rules/types';
import { Badge } from '@core/components/ui/badge';
import { StatusLabel } from '@core/components/ui/status-pixel';
import { useDataTableState } from '@core/hooks/use-data-table-state';
import { useTranslation } from '@core/hooks/use-translation';
import { cn } from '@core/lib/utils';
import {
  describeActionTarget,
  getDeliveryDisplay,
  getEventName,
} from '@peppol/components/rules/rules-data';
import { type ColumnDef, getCoreRowModel, useReactTable } from '@tanstack/react-table';
import { Loader2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

const PAGE_SIZE = 25;

/** Whether a delivery can be sent again: once it has an outcome. */
export function canRedeliver(delivery: RuleDeliveryDto) {
  return (
    delivery.status === 'succeeded' ||
    delivery.status === 'failed' ||
    delivery.status === 'giving_up'
  );
}

/**
 * Every delivery of a rule, newest first, one row per action that ran for an
 * event, with a way to send a delivery again.
 */
export function RuleDeliveries({
  rule,
  eventTypes,
  fetchPage,
  onRetry,
}: {
  rule: RuleDto;
  eventTypes: EventTypeDto[];
  fetchPage: (page: number, limit: number) => Promise<RuleDeliveriesPageDto | null>;
  /** Queues the delivery again; the list then reloads its page. */
  onRetry: (deliveryId: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const { page, paginationState, onPaginationChange } = useDataTableState({
    tableId: 'rule-deliveries',
    defaultLimit: PAGE_SIZE,
  });
  const [deliveries, setDeliveries] = useState<RuleDeliveryDto[]>([]);
  const [total, setTotal] = useState(0);
  const [pageCount, setPageCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const result = await fetchPage(page, paginationState.pageSize);
      if (!result) return;
      setDeliveries(result.deliveries);
      setTotal(result.pagination.total);
      setPageCount(result.pagination.totalPages);
    } finally {
      setIsLoading(false);
    }
  }, [fetchPage, page, paginationState.pageSize]);

  useEffect(() => {
    load();
  }, [load]);

  const columns = useMemo<ColumnDef<RuleDeliveryDto>[]>(
    () => [
      {
        id: 'status',
        header: t`Status`,
        size: 110,
        cell: ({ row }) => {
          const display = getDeliveryDisplay(row.original, t);
          return (
            <StatusLabel
              shape={display.shape}
              tone={display.tone}
              className={cn('text-sm font-normal whitespace-nowrap', display.mono && 'font-mono')}
            >
              {display.label}
            </StatusLabel>
          );
        },
      },
      {
        id: 'event',
        header: t`Event`,
        cell: ({ row }) => (
          <span className="font-mono text-xs">
            {getEventName(row.original.eventType, eventTypes)}
          </span>
        ),
      },
      {
        id: 'action',
        header: t`Action`,
        cell: ({ row }) => {
          const delivery = row.original;
          const action = rule.actions[delivery.actionIndex];
          const target = action
            ? describeActionTarget(action)
            : t`Action #${delivery.actionIndex + 1}`;
          return (
            <div className="flex max-w-72 min-w-0 items-center gap-2">
              <Badge variant="tag">
                {delivery.actionType === 'webhook' ? t`Webhook` : t`Email`}
              </Badge>
              <span
                className={cn('truncate text-xs', delivery.actionType === 'webhook' && 'font-mono')}
                title={target}
              >
                {target}
              </span>
            </div>
          );
        },
      },
      {
        id: 'attempts',
        header: () => <div className="text-right">{t`Attempts`}</div>,
        size: 90,
        cell: ({ row }) => (
          <div className="text-right text-xs tabular-nums">{row.original.attempts}</div>
        ),
      },
      {
        id: 'time',
        header: () => <div className="text-right">{t`Time`}</div>,
        size: 120,
        cell: ({ row }) => (
          <DateTime
            value={row.original.processedAt ?? row.original.updatedAt}
            format="eventTime"
            className="block text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums"
          />
        ),
      },
      {
        id: 'lastError',
        header: t`Last error`,
        cell: ({ row }) =>
          row.original.lastError && row.original.status !== 'succeeded' ? (
            <span
              className="line-clamp-2 text-xs whitespace-normal text-warning-foreground"
              title={row.original.lastError}
            >
              {row.original.lastError}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          ),
      },
      {
        id: 'retry',
        header: () => null,
        size: 110,
        cell: ({ row }) =>
          canRedeliver(row.original) ? (
            <div className="flex justify-end">
              <AsyncButton
                variant="ghost"
                size="sm"
                onClick={async () => {
                  await onRetry(row.original.id);
                  await load();
                }}
              >
                {row.original.status === 'succeeded' ? t`Redeliver` : t`Retry`}
              </AsyncButton>
            </div>
          ) : null,
      },
    ],
    [t, eventTypes, rule.actions, onRetry, load],
  );

  const table = useReactTable({
    data: deliveries,
    columns,
    getRowId: (delivery) => delivery.id,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    pageCount,
    rowCount: total,
    onPaginationChange,
    state: { pagination: paginationState },
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-8">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (total === 0) {
    return (
      <p className="rounded-lg border px-4 py-3 text-sm text-muted-foreground">
        {t`No deliveries yet. They show up here once an event matches this rule.`}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {rule.actions.length > 1 && (
        <p className="text-sm text-muted-foreground">
          {t`Each action of this rule is a delivery of its own: one event gives ${rule.actions.length} deliveries.`}
        </p>
      )}
      <DataTable columns={columns} table={table} arrangement="edge" />
      <DataTablePagination table={table} variant="compact" />
    </div>
  );
}
