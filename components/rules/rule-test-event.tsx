import { AsyncButton } from "@core/components/async-button";
import { CodeBlock } from "@core/components/code-block";
import { DetailSection } from "@core/components/detail-list";
import { requestJson } from "@core/components/rules/rules-api";
import type {
  RuleDeliveryAttemptDto,
  RuleDeliverySummaryDto,
  RuleDto,
} from "@core/components/rules/types";
import { Badge } from "@core/components/ui/badge";
import { toast } from "@core/components/ui/sonner";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { useActiveTeam } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";
import { formatDuration, getDeliveryDisplay } from "@peppol/components/rules/rules-data";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useState } from "react";

type TestDelivery = RuleDeliverySummaryDto & { attempt: RuleDeliveryAttemptDto | null };

/**
 * "Send test event": runs a sample event through the saved rule's actions now and
 * shows what each endpoint or mail service answered. Tests skip the condition,
 * are marked as tests for the receiver, and are not retried.
 */
export function RuleTestEvent({
  rule,
  eventLabel,
  hasUnsavedChanges,
  onSent,
}: {
  rule: RuleDto;
  eventLabel: string;
  hasUnsavedChanges: boolean;
  /** After a test, so the recent deliveries show it. */
  onSent?: () => void;
}) {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  const [results, setResults] = useState<TestDelivery[] | null>(null);

  async function send() {
    if (!activeTeam?.id) return;
    try {
      const json = await requestJson(`/${activeTeam.id}/rules/${rule.id}/test`, { method: "POST" });
      if (!json.success) {
        toast.error(stringifyActionFailure(json.errors));
        return;
      }
      setResults(json.deliveries as TestDelivery[]);
      onSent?.();
    } catch (error) {
      console.error(error);
      toast.error(t`Failed to send the test event`);
    }
  }

  const allSucceeded = results !== null && results.every((delivery) => delivery.status === "succeeded");

  return (
    <DetailSection title={t`Try it`}>
      <div className="flex flex-col gap-3 rounded-lg border p-4">
        <p className="text-sm text-foreground/80">
          {t`Send a sample "${eventLabel}" event through this rule's actions now. It skips the condition and is marked as a test, so receivers can tell it from real events.`}
        </p>
        <div className="flex items-center gap-3">
          <AsyncButton variant="outline" onClick={send} disabled={hasUnsavedChanges}>
            {t`Send test event`}
          </AsyncButton>
          {hasUnsavedChanges && (
            <span className="text-xs text-muted-foreground">{t`Save the rule to test your changes.`}</span>
          )}
        </div>

        {results && (
          <div
            role="status"
            className={cn(
              "rounded-md border p-3 text-sm",
              allSucceeded ? "border-success-line bg-success-soft" : "border-warning-line bg-warning-soft"
            )}
          >
            <p className={cn("font-medium", allSucceeded ? "text-success" : "text-warning-foreground")}>
              {allSucceeded ? t`Test event delivered` : t`The test event did not reach every action`}
            </p>
            <ul className="mt-2 flex flex-col gap-3">
              {results.map((delivery) => {
                const display = getDeliveryDisplay(delivery, t);
                const attempt = delivery.attempt;
                const duration = formatDuration(attempt?.durationMs);
                return (
                  <li key={delivery.id} className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <Badge variant="tag">{delivery.actionType === "webhook" ? t`Webhook` : t`Email`}</Badge>
                        <span className="truncate font-mono text-xs" title={delivery.target ?? undefined}>
                          {delivery.target}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {duration && <span className="text-xs text-muted-foreground tabular-nums">{duration}</span>}
                        <StatusLabel
                          shape={display.shape}
                          tone={display.tone}
                          className={cn("text-sm font-normal whitespace-nowrap", display.mono && "font-mono")}
                        >
                          {display.label}
                        </StatusLabel>
                      </div>
                    </div>
                    {delivery.lastError && delivery.status !== "succeeded" && (
                      <span className="text-xs text-warning-foreground">{delivery.lastError}</span>
                    )}
                    {attempt?.responseBody && (
                      <CodeBlock
                        code={attempt.responseBody + (attempt.responseBodyTruncated ? "\n…" : "")}
                        className="max-h-40 overflow-y-auto bg-background"
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </DetailSection>
  );
}
