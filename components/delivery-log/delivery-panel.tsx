import { AsyncButton } from "@core/components/async-button";
import { CodeBlock } from "@core/components/code-block";
import { DateTime } from "@core/components/date-time";
import { DetailItem, DetailList, DetailSection } from "@core/components/detail-list";
import { SidePanel } from "@core/components/side-panel";
import { requestJson } from "@core/components/rules/rules-api";
import type {
  EventTypeDto,
  RuleDeliveryAttemptDto,
  RuleDeliveryDto,
  TeamRuleDeliveryDetailDto,
} from "@core/components/rules/types";
import { Alert, AlertDescription, AlertTitle } from "@core/components/ui/alert";
import { Badge } from "@core/components/ui/badge";
import { ButtonLink } from "@core/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@core/components/ui/collapsible";
import { toast } from "@core/components/ui/sonner";
import { Spinner } from "@core/components/ui/spinner";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { useActiveTeam } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import type { TranslationFunction } from "@core/lib/translations";
import { cn } from "@core/lib/utils";
import { formatDuration, getDeliveryDisplay, getEventName } from "@peppol/components/rules/rules-data";
import { getDeliveryLogDisplay, getDeliveryTypeLabel, getDocumentLabel } from "./display";
import { useDeliveryTime } from "./delivery-time";
import type { DeliveryLogEntryDto } from "./types";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";

function formatJson(value: unknown) {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/** A delivery opened on the Delivery log: what it is, where it went, and each attempt. */
export function DeliveryPanel({
  entry,
  eventTypes,
  onClose,
  onReplayed,
}: {
  entry: DeliveryLogEntryDto;
  eventTypes: EventTypeDto[];
  onClose: () => void;
  /** After a replay was queued, so the list can show the delivery's new state. */
  onReplayed: () => void;
}) {
  const { t } = useTranslation();
  const display = getDeliveryLogDisplay(entry, t);
  const { detail, failed, replay } = useRuleDeliveryDetail(entry, onReplayed);
  // A delivery that got through can still be sent again; one that failed offers it in the callout.
  const canReplayFromFooter = detail?.delivery.status === "succeeded";

  return (
    <SidePanel
      eyebrow={
        <span className="flex items-center gap-2">
          <Badge variant="tag">{getDeliveryTypeLabel(entry, t)}</Badge>
          {entry.isTest && <Badge variant="outline">{t`Test`}</Badge>}
          <StatusLabel
            shape={display.shape}
            tone={display.tone}
            className={cn("text-xs font-normal", display.mono && "font-mono")}
          >
            {display.label}
          </StatusLabel>
        </span>
      }
      title={<span className="block truncate">{entry.ruleName}</span>}
      subtitle={<span className="block truncate font-mono text-xs">{entry.target}</span>}
      onClose={onClose}
      footer={
        (entry.document || canReplayFromFooter) && (
          <>
            {entry.document && (
              <ButtonLink render={<Link to={`/documents/${entry.document.id}`} />} variant="outline" size="sm">
                {t`Open document`}
              </ButtonLink>
            )}
            {canReplayFromFooter && (
              <AsyncButton variant="outline" size="sm" onClick={replay} title={REPLAY_HINT(t)}>
                {t`Replay`}
              </AsyncButton>
            )}
          </>
        )
      }
    >
      {failed ? (
        <p className="text-sm text-muted-foreground">{t`Failed to load the delivery.`}</p>
      ) : !detail ? (
        <div className="flex justify-center py-2">
          <Spinner />
        </div>
      ) : (
        <RuleDeliveryDetail
          entry={entry}
          detail={detail}
          eventTypes={eventTypes}
          onReplay={replay}
        />
      )}
    </SidePanel>
  );
}

/** What a replay does, for the button's tooltip. */
const REPLAY_HINT = (t: TranslationFunction) =>
  t`Sends the same body again with the same X-Idempotency-Key, so the receiver can tell it is a duplicate.`;

/** A delivery's detail with its attempts, and sending it again. */
function useRuleDeliveryDetail(entry: DeliveryLogEntryDto, onReplayed: () => void) {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  const [detail, setDetail] = useState<TeamRuleDeliveryDetailDto | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    if (!activeTeam?.id) return;
    try {
      const json = await requestJson(`/${activeTeam.id}/rule-deliveries/${entry.id}`);
      if (!json.success) throw new Error(stringifyActionFailure(json.errors));
      setDetail(json as TeamRuleDeliveryDetailDto);
      setFailed(false);
    } catch (error) {
      console.error(error);
      setFailed(true);
    }
  }, [activeTeam?.id, entry.id]);

  useEffect(() => {
    setDetail(null);
    load();
  }, [load]);

  const replay = useCallback(async () => {
    if (!activeTeam?.id || !detail) return;
    const json = await requestJson(
      `/${activeTeam.id}/rules/${detail.delivery.ruleId}/deliveries/${detail.delivery.id}/retry`,
      { method: "POST" }
    ).catch(() => null);
    if (!json?.success) {
      toast.error(t`Failed to requeue delivery`);
      return;
    }
    toast.success(t`Delivery queued`);
    await load();
    onReplayed();
  }, [activeTeam?.id, detail, load, onReplayed, t]);

  return { detail, failed, replay };
}

function RuleDeliveryDetail({
  entry,
  detail,
  eventTypes,
  onReplay,
}: {
  entry: DeliveryLogEntryDto;
  detail: TeamRuleDeliveryDetailDto;
  eventTypes: EventTypeDto[];
  onReplay: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [openAttemptId, setOpenAttemptId] = useState<string | null>(null);

  const { delivery, attempts, webhookBody } = detail;
  const event = delivery.payload as { payload?: unknown } | null;
  // The side panel already pads its body and spaces the sections.
  return (
    <>
      <DeliveryCallout entry={entry} delivery={delivery} onReplay={onReplay} />

      <DetailList>
        <DetailItem label={t`Rule`}>
          <Link to={`/webhooks/${delivery.ruleId}`} className="underline underline-offset-4">
            {delivery.ruleName}
          </Link>
        </DetailItem>
        <DetailItem label={t`Event`} mono>
          {getEventName(delivery.eventType, eventTypes)}
        </DetailItem>
        {/* A test event names a sample document, which does not exist. */}
        {entry.document && (
          <DetailItem label={t`Document`}>
            <Link to={`/documents/${entry.documentId}`} className="underline underline-offset-4">
              {getDocumentLabel(entry, t)}
            </Link>
          </DetailItem>
        )}
        <DetailItem label={t`Created`}>
          <DateTime value={delivery.createdAt} format="eventTime" />
        </DetailItem>
        <DetailItem label={t`Idempotency key`} mono>
          {delivery.id}
        </DetailItem>
      </DetailList>

      <DetailSection title={t`Attempts`}>
        {attempts.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {delivery.attempts > 0
              ? t`The attempts of this delivery are older than the period they are kept for.`
              : t`Not tried yet.`}
          </p>
        ) : (
          <ol className="flex flex-col rounded-lg border">
            {[...attempts].reverse().map((attempt) => (
              <AttemptRow
                key={attempt.id}
                attempt={attempt}
                actionType={delivery.actionType}
                deliveryTarget={delivery.target}
                // One attempt open at a time; all start closed.
                open={openAttemptId === attempt.id}
                onOpenChange={(open) => setOpenAttemptId(open ? attempt.id : null)}
              />
            ))}
          </ol>
        )}
      </DetailSection>

      <DetailSection title={delivery.actionType === "webhook" ? t`Request body` : t`Event`}>
        <CodeBlock
          code={formatJson(delivery.actionType === "webhook" ? webhookBody : event?.payload)}
          copyable
          className="max-h-80 overflow-y-auto"
        />
      </DetailSection>
    </>
  );
}

/**
 * Why a delivery did not get through, what happens next and the way to send it
 * again: for a delivery that will be retried or was given up. A delivery waiting
 * to go out says so; one that got through needs no callout.
 */
function DeliveryCallout({
  entry,
  delivery,
  onReplay,
}: {
  entry: DeliveryLogEntryDto;
  delivery: TeamRuleDeliveryDetailDto["delivery"];
  onReplay: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const { dayAndTime } = useDeliveryTime();

  if (delivery.status === "pending" || delivery.status === "in_flight") {
    return (
      <Alert variant="info">
        <AlertTitle>{t`Waiting to be sent`}</AlertTitle>
        <AlertDescription>{t`It goes out on the next run of the delivery worker, within seconds.`}</AlertDescription>
      </Alert>
    );
  }
  if (delivery.status !== "failed" && delivery.status !== "giving_up") return null;

  const status = delivery.lastResponseStatus;
  const isWebhook = delivery.actionType === "webhook";
  const title = !isWebhook
    ? t`The email could not be sent`
    : status === null
      ? t`The endpoint could not be reached`
      : delivery.attempts > 1
        ? t`Endpoint keeps returning ${status}`
        : t`Endpoint returned ${status}`;

  let next: string;
  if (delivery.status === "failed") {
    next = t`Next automatic retry: ${dayAndTime(delivery.retryAt)} (attempt ${delivery.attempts + 1} of ${entry.maxAttempts}).`;
  } else if (entry.isTest) {
    next = t`Test events are sent once and not retried.`;
  } else if (isWebhook && status !== null && delivery.attempts < entry.maxAttempts) {
    next = t`This status is not retried automatically.`;
  } else {
    next = delivery.attempts === 1 ? t`No more automatic retries.` : t`No more automatic retries after ${delivery.attempts} attempts.`;
  }
  const fix = isWebhook ? t`Replay now once the receiving system is fixed.` : t`Replay now once the problem is fixed.`;

  return (
    <Alert variant="warning" className="gap-2">
      <AlertTitle className="font-semibold">{title}</AlertTitle>
      <AlertDescription className="flex flex-col gap-3">
        <span>
          {next} {fix}
        </span>
        <AsyncButton size="sm" className="self-start" onClick={onReplay} title={REPLAY_HINT(t)}>
          {t`Replay now`}
        </AsyncButton>
      </AlertDescription>
    </Alert>
  );
}

/**
 * One attempt as a row: its number, when it started, how long it took and what
 * came back. Opening it shows the error, the response body and where it went.
 */
function AttemptRow({
  attempt,
  actionType,
  deliveryTarget,
  open,
  onOpenChange,
}: {
  attempt: RuleDeliveryAttemptDto;
  actionType: RuleDeliveryDto["actionType"];
  deliveryTarget: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { dayAndTime, full } = useDeliveryTime();
  const display = getDeliveryDisplay(
    {
      status: attempt.succeeded ? "succeeded" : "giving_up",
      lastResponseStatus: attempt.responseStatus,
      actionType,
    },
    t
  );
  const emailMessageId = attempt.details?.emailMessageId;

  return (
    <li className="border-b last:border-b-0">
      <Collapsible open={open} onOpenChange={onOpenChange}>
        <CollapsibleTrigger className="group flex w-full items-center justify-between gap-3 px-4 py-2 text-left text-xs hover:bg-accent">
          <span className="flex min-w-0 items-center gap-2">
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[panel-open]:rotate-90" />
            <span className="text-muted-foreground tabular-nums">#{attempt.attempt}</span>
            <time dateTime={attempt.startedAt} title={full(attempt.startedAt)} className="tabular-nums">
              {dayAndTime(attempt.startedAt)}
            </time>
          </span>
          <span className="flex shrink-0 items-center gap-3">
            <span className="text-muted-foreground tabular-nums">{formatDuration(attempt.durationMs)}</span>
            <StatusLabel
              shape={display.shape}
              tone={display.tone}
              className={cn("text-[11px] font-normal", display.mono ? "font-mono" : "font-medium")}
            >
              {display.label}
            </StatusLabel>
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="flex flex-col gap-3 px-4 pt-1 pb-3">
            {attempt.error && !attempt.succeeded && (
              <p className="text-xs text-warning-foreground">{attempt.error}</p>
            )}
            <DetailList>
              <DetailItem label={t`Started`}>
                <DateTime value={attempt.startedAt} format="dateTimeFull" />
              </DetailItem>
              <DetailItem label={t`Duration`}>{formatDuration(attempt.durationMs) ?? "—"}</DetailItem>
              {attempt.responseStatus !== null && (
                <DetailItem label={t`HTTP status`} mono>
                  {attempt.responseStatus}
                </DetailItem>
              )}
              {attempt.target !== deliveryTarget && (
                <DetailItem label={actionType === "email" ? t`Sent to` : t`Endpoint`} mono>
                  {attempt.target}
                </DetailItem>
              )}
              {emailMessageId && (
                <DetailItem label={t`Message ID`} mono>
                  {emailMessageId}
                </DetailItem>
              )}
            </DetailList>
            {attempt.responseBody ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-xs text-muted-foreground">
                  {attempt.responseBodyTruncated ? t`Response (first 4 KB)` : t`Response`}
                </span>
                <CodeBlock
                  code={attempt.responseBody + (attempt.responseBodyTruncated ? "\n…" : "")}
                  copyable
                  // A response body is often one long line; wrap it rather than scroll sideways.
                  className="max-h-48 overflow-y-auto [&_pre]:break-all [&_pre]:whitespace-pre-wrap"
                />
              </div>
            ) : (
              actionType === "webhook" && (
                <p className="text-xs text-muted-foreground">{t`The endpoint sent no response body.`}</p>
              )
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}
