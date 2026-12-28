import { notifyTeam, registerNotificationKind } from "@core/data/notifications";
import type { Tx } from "@core/data/rules/db";
import type { NotificationContent, NotificationRecord, NotificationRenderContext } from "@core/lib/notifications/types";
import { formatNumber } from "@core/lib/number-format";
import type { TranslationFunction } from "@core/lib/translations";
import { appUrl } from "@peppol/utils/app-urls";

export const REGISTRATION_PROBLEM_KIND = "exchange.registration_problem";

/** Why an identifier was taken off a company without the team asking for it. */
export type IdentifierRemovalReason =
  | "heldByOtherRecipient"
  | "organisationDeleted"
  | "publishedElsewhere"
  | "refusedByNetwork";

type RegistrationProblemData = { companyName: string } & (
  | { problem: "company"; error: string; isUpdate: boolean }
  | { problem: "identifier"; identifier: string; reason: IdentifierRemovalReason }
);
type ProblemCompany = { id: string; name: string; teamId: string };

const notifyMembers = (
  { id, teamId }: ProblemCompany,
  { data, key, occurrence }: { data: RegistrationProblemData; key: string; occurrence: string },
  tx: Tx
) =>
  notifyTeam({
    data,
    idempotencyKey: `${REGISTRATION_PROBLEM_KIND}:${data.problem}:${occurrence}`,
    key,
    kind: REGISTRATION_PROBLEM_KIND,
    subject: { id, type: "company" },
    teamId,
    tx,
  });

/**
 * Call it when a finished check could not be carried through on the network, in
 * the transaction that records the error. `isUpdate` when a registration that was
 * already there had to change.
 */
export async function notifyCompanyRegistrationFailed(
  company: ProblemCompany,
  { error, isUpdate, sessionId }: { error: string; isUpdate: boolean; sessionId: string },
  tx: Tx
) {
  await notifyMembers(
    company,
    { data: { companyName: company.name, error, isUpdate, problem: "company" }, key: company.id, occurrence: sessionId },
    tx
  );
}

/**
 * Call it when an identifier is taken off a company, in the transaction that
 * deletes it: nothing else keeps a record of it. Not for a removal the team
 * asked for.
 */
export async function notifyIdentifierRemoved(
  company: ProblemCompany,
  removed: { id: string; identifier: string; scheme: string },
  reason: IdentifierRemovalReason,
  tx: Tx
) {
  const identifier = `${removed.scheme}:${removed.identifier}`;
  await notifyMembers(
    company,
    {
      data: { companyName: company.name, identifier, problem: "identifier", reason },
      key: `${company.id}:${identifier}`,
      occurrence: removed.id,
    },
    tx
  );
}

const explainRegistrationProblem = (t: TranslationFunction, teamName: string) =>
  t`You get this email because you turned on "Registration problems" for ${teamName}.`;

function getRemovalReasonText(t: TranslationFunction, reason: IdentifierRemovalReason) {
  switch (reason) {
    case "heldByOtherRecipient":
      return t`Another recipient already uses this identifier`;
    case "organisationDeleted":
      return t`The organisation was deleted from its national register`;
    case "publishedElsewhere":
      return t`Another provider already publishes this identifier`;
    case "refusedByNetwork":
      return t`The Peppol network refused this identifier`;
  }
}

function renderRegistrationProblem(
  { t, team }: NotificationRenderContext,
  { data, subject }: NotificationRecord<RegistrationProblemData>
): NotificationContent {
  const { companyName } = data;
  const shared = {
    explanation: explainRegistrationProblem(t, team.name),
    link: { label: t`Open company`, url: appUrl(`/companies/${subject.id}`) },
  };
  if (data.problem === "company") {
    return {
      ...shared,
      eyebrow: t`Registration failed`,
      fields: [
        { label: t`Company`, value: companyName },
        { label: t`Reason`, value: t(data.error) },
      ],
      title: data.isUpdate
        ? t`The Peppol registration of ${companyName} could not be updated`
        : t`${companyName} could not be registered on Peppol`,
    };
  }
  const { identifier, reason } = data;
  // Only this one was registered before; the others were refused
  const wasRegistered = reason === "organisationDeleted";

  return {
    ...shared,
    eyebrow: wasRegistered ? t`Registration removed` : t`Registration failed`,
    fields: [
      { label: t`Company`, value: companyName },
      { label: t`Identifier`, style: "mono", value: identifier },
      { label: t`Reason`, value: getRemovalReasonText(t, reason) },
    ],
    summary: wasRegistered
      ? t`The company can no longer receive documents on this identifier.`
      : t`We removed the identifier from the company, so that it does not hold up the rest of the registration.`,
    title: wasRegistered
      ? t`The registration of ${identifier} for ${companyName} was removed`
      : t`${identifier} was not registered for ${companyName}`,
  };
}

const renderRegistrationProblems = async (
  { language, t, team }: NotificationRenderContext,
  problems: NotificationRecord<RegistrationProblemData>[]
): Promise<NotificationContent> => ({
  explanation: explainRegistrationProblem(t, team.name),
  eyebrow: t`Registration problems`,
  link: { label: t`Open companies`, url: appUrl("/companies") },
  title: t`${formatNumber(problems.length, language)} registration problems`,
});

export function registerRegistrationProblemNotifications() {
  registerNotificationKind<RegistrationProblemData>({
    defaultChannels: [],
    kind: REGISTRATION_PROBLEM_KIND,
    permission: "exchange.identifiers.read",
    preferenceScope: "team",
    render: async (context, notification) => renderRegistrationProblem(context, notification),
    renderGroup: renderRegistrationProblems,
    supportsSummary: true,
    ui: {
      description: "Companies and identifiers that could not be registered, and registrations that were removed",
      group: "Problems",
      label: "Registration problems",
    },
  });
}
