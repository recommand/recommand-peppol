import { notifyTeam, registerNotificationKind } from "@core/data/notifications";
import type { RuleActionGivenUpEvent } from "@core/lib/backend-events";
import type { NotificationContent, NotificationRecord, NotificationRenderContext } from "@core/lib/notifications/types";
import { formatNumber } from "@core/lib/number-format";
import { parseRuleAction } from "@core/data/rules/rules";
import type { TranslationFunction } from "@core/lib/translations";
import { appUrl } from "@peppol/utils/app-urls";

export const RULE_ACTION_PROBLEM_KIND = "exchange.rule_action_problem";

type RuleActionProblemData = {
  actionType: "email" | "webhook";
  error: string | null;
  responseStatus: number | null;
  ruleName: string;
  /** Where the action delivers to. For a webhook only the host, as the rest of its URL can hold a secret. */
  target: string[];
};

/**
 * Tells about a rule action we stopped retrying. The failures since its last
 * success are one problem, so they are told once.
 */
export async function notifyRuleActionGivenUp(
  _event: string,
  { actionIndex, error, lastSucceededId, responseStatus, rule, teamId }: RuleActionGivenUpEvent
) {
  if (!rule.enabled) return;
  const action = parseRuleAction(rule.actions[actionIndex]);
  await notifyTeam({
    data: {
      actionType: action.type,
      error,
      responseStatus,
      ruleName: rule.name,
      target: action.type === "webhook" ? [new URL(action.config.url).host] : action.config.to,
    } satisfies RuleActionProblemData,
    idempotencyKey: `${RULE_ACTION_PROBLEM_KIND}:${rule.id}:${actionIndex}:${lastSucceededId ?? "never"}`,
    key: `${rule.id}:${actionIndex}`,
    kind: RULE_ACTION_PROBLEM_KIND,
    subject: { id: rule.id, type: "rule" },
    teamId,
  });
}

const explainRuleActionProblem = (t: TranslationFunction, teamName: string) =>
  t`You get this email because you turned on "Failing webhooks and email actions" for ${teamName}.`;

function renderRuleActionProblem(
  { t, team }: NotificationRenderContext,
  { data, subject }: NotificationRecord<RuleActionProblemData>
): NotificationContent {
  const { actionType, error, responseStatus, ruleName, target } = data;
  const isWebhook = actionType === "webhook";
  const reason = isWebhook && responseStatus !== null ? `HTTP ${responseStatus}` : error;

  return {
    explanation: explainRuleActionProblem(t, team.name),
    eyebrow: isWebhook ? t`Webhook failed` : t`Email action failed`,
    fields: [
      { label: t`Rule`, value: ruleName },
      { label: isWebhook ? t`Webhook` : t`To`, value: target },
      ...(reason ? [{ label: t`Reason`, value: reason }] : []),
    ],
    link: { label: t`Open rule`, url: appUrl(`/webhooks/${subject.id}?tab=deliveries`) },
    summary: t`We stopped retrying a delivery. If more of them fail, you only hear about it again once the action has worked in between.`,
    title: isWebhook ? t`The webhook of "${ruleName}" failed` : t`The email action of "${ruleName}" failed`,
  };
}

const renderRuleActionProblems = async (
  { language, t, team }: NotificationRenderContext,
  problems: NotificationRecord<RuleActionProblemData>[]
): Promise<NotificationContent> => ({
  explanation: explainRuleActionProblem(t, team.name),
  eyebrow: t`Failing webhooks and email actions`,
  link: { label: t`Open rules and webhooks`, url: appUrl("/webhooks") },
  title: t`${formatNumber(problems.length, language)} webhooks and email actions failed`,
});

export function registerRuleActionProblemNotifications() {
  registerNotificationKind<RuleActionProblemData>({
    defaultChannels: [],
    kind: RULE_ACTION_PROBLEM_KIND,
    permission: "core.rules.read",
    preferenceScope: "team",
    render: async (context, notification) => renderRuleActionProblem(context, notification),
    renderGroup: renderRuleActionProblems,
    supportsSummary: true,
    ui: {
      description: "Rule actions we stopped retrying",
      group: "Problems",
      label: "Failing webhooks and email actions",
    },
  });
}
