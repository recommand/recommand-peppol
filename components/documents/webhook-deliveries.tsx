import { DateTime } from "@core/components/date-time";
import { DetailSection } from "@core/components/detail-list";
import { Badge } from "@core/components/ui/badge";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { useActiveTeam } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";
import { getDeliveryLogDisplay } from "@peppol/components/delivery-log/display";
import { deliveryLogHref, type DeliveryLogEntryDto } from "@peppol/components/delivery-log/types";
import { getEventName, useEventTypes } from "@peppol/components/rules/rules-data";
import { appFetch } from "@recommand/lib/client";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

const LIMIT = 20;

/**
 * The webhooks and rule emails sent about a document, newest first: which event,
 * where to, and what came back. Each opens the delivery on the Delivery log.
 */
export function WebhookDeliveries({ documentId }: { documentId: string }) {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  const eventTypes = useEventTypes();
  const [entries, setEntries] = useState<DeliveryLogEntryDto[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!activeTeam?.id) return;
    let cancelled = false;
    const query = new URLSearchParams({ documentId, limit: String(LIMIT) });
    appFetch(`/api/peppol/${activeTeam.id}/delivery-log?${query}`)
      .then((response) => response.json())
      .then((json) => {
        if (cancelled) return;
        if (!json.success) throw new Error("Failed to load webhook deliveries");
        setEntries(json.entries as DeliveryLogEntryDto[]);
        setHasMore(Boolean(json.nextCursor));
      })
      .catch((error) => {
        console.error(error);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTeam?.id, documentId]);

  return (
    <DetailSection
      title={t`Webhook deliveries`}
      action={
        entries && entries.length > 0 && (
          <Link
            to={deliveryLogHref({ document: documentId })}
            className="text-xs underline-offset-4 hover:underline"
          >
            {hasMore ? t`All in the delivery log` : t`In the delivery log`}
          </Link>
        )
      }
    >
      {failed ? (
        <p className="text-sm text-muted-foreground">{t`Failed to load the webhook deliveries.`}</p>
      ) : entries === null ? null : entries.length === 0 ? (
        <p className="rounded-lg border px-4 py-3 text-sm text-muted-foreground">
          {t`No webhooks or rule emails were sent about this document.`}
        </p>
      ) : (
        <ul className="flex flex-col rounded-lg border">
          {entries.map((entry) => {
            const display = getDeliveryLogDisplay(entry, t);
            return (
              <li key={entry.id} className="border-b last:border-b-0">
                <Link
                  to={deliveryLogHref({ document: documentId, delivery: entry.id })}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-accent"
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <Badge variant="tag">{entry.type === "webhook" ? t`Webhook` : t`Email`}</Badge>
                      {entry.isTest && <Badge variant="outline">{t`Test`}</Badge>}
                      <span className="truncate font-mono text-xs" title={entry.target ?? undefined}>
                        {entry.target}
                      </span>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {getEventName(entry.eventType ?? "", eventTypes)} ·{" "}
                      <DateTime value={entry.createdAt} format="eventTime" />
                    </span>
                  </div>
                  <StatusLabel
                    shape={display.shape}
                    tone={display.tone}
                    className={cn("shrink-0 text-sm font-normal whitespace-nowrap", display.mono && "font-mono")}
                  >
                    {display.label}
                  </StatusLabel>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </DetailSection>
  );
}
