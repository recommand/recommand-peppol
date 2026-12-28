import { notify, registerNotificationKind } from "@core/data/notifications";
import type { Tx } from "@core/data/rules/db";
import { teamMembers } from "@core/db/schema";
import type { NotificationContent, NotificationRecord, NotificationRenderContext } from "@core/lib/notifications/types";
import { formatNumber } from "@core/lib/number-format";
import type { TranslationFunction } from "@core/lib/translations";
import { companies, documentDeliveries, transmittedDocuments } from "@peppol/db/schema";
import { getDeliveryFailureText, UNKNOWN_OUTCOME_AFTER_MS } from "@peppol/lib/client/document-status";
import { getDocumentSummary } from "@peppol/lib/client/document-summary";
import { getDocumentTypeLabel } from "@peppol/lib/client/document-type-labels";
import { appDocumentUrl, appUrl } from "@peppol/utils/app-urls";
import { db } from "@recommand/db";
import { and, desc, eq, inArray, isNull, lt } from "drizzle-orm";

export const DELIVERY_PROBLEM_KIND = "exchange.delivery_problem";

const SHOWN_RECIPIENT_LINES = 4;

/** Documents per transaction, so a burst doesn't hold its rows for long. */
const BATCH_SIZE = 100;

type DeliveryProblemData = { status: "failed" | "unknown" };
type ProblemDocument = { documentId: string; teamId: string };

/**
 * Tells the members who turned the topic on, once per document and status. A
 * document that fails after its outcome was unknown is told about again.
 */
async function notifyMembers({ documentId, teamId }: ProblemDocument, status: DeliveryProblemData["status"], tx?: Tx) {
  const members = await (tx ?? db).select({ userId: teamMembers.userId }).from(teamMembers).where(eq(teamMembers.teamId, teamId));
  await notify({
    data: { status } satisfies DeliveryProblemData,
    idempotencyKey: `${DELIVERY_PROBLEM_KIND}:${status}:${documentId}`,
    key: documentId,
    kind: DELIVERY_PROBLEM_KIND,
    subject: { id: documentId, type: "document" },
    teamId,
    tx,
    userIds: members.flatMap((member) => member.userId ?? []),
  });
}

/**
 * Call it when a delivery failed, in the transaction that records the failure.
 * Not for a Peppol failure that an email fallback takes over: that is only a
 * problem when the fallback fails as well, or stays unconfirmed.
 */
export async function notifyDeliveryFailed(document: ProblemDocument, tx?: Tx) {
  await notifyMembers(document, "failed", tx);
}

/**
 * Tells about the documents that arrived nowhere and have a delivery without an
 * outcome for `UNKNOWN_OUTCOME_AFTER_MS`. Each delivery is looked at once, so a
 * member who turns the topic on later is not told about it. Returns the number
 * of documents.
 */
export async function notifyUnknownOutcomes(now = new Date()): Promise<number> {
  const isDue = and(
    eq(documentDeliveries.status, "pending"),
    lt(documentDeliveries.statusChangedAt, new Date(now.getTime() - UNKNOWN_OUTCOME_AFTER_MS)),
    isNull(documentDeliveries.outcomeUnknownAt)
  );
  let total = 0;
  while (true) {
    const { found, unknown } = await db.transaction(async (tx) => {
      const due = await tx
        .selectDistinct({ documentId: documentDeliveries.transmittedDocumentId, teamId: documentDeliveries.teamId })
        .from(documentDeliveries)
        .where(isDue)
        .limit(BATCH_SIZE);
      if (due.length === 0) return { found: 0, unknown: 0 };

      const documentIds = due.map((document) => document.documentId);
      // Of two runs at the same time, only one gets to mark a delivery
      const marked = await tx
        .update(documentDeliveries)
        .set({ outcomeUnknownAt: now })
        .where(and(inArray(documentDeliveries.transmittedDocumentId, documentIds), isDue))
        .returning({ documentId: documentDeliveries.transmittedDocumentId });
      const delivered = await tx
        .select({ documentId: documentDeliveries.transmittedDocumentId })
        .from(documentDeliveries)
        .where(and(inArray(documentDeliveries.transmittedDocumentId, documentIds), eq(documentDeliveries.status, "delivered")));
      const markedIds = new Set(marked.map((delivery) => delivery.documentId));
      const deliveredIds = new Set(delivered.map((delivery) => delivery.documentId));
      const documents = due.filter(({ documentId }) => markedIds.has(documentId) && !deliveredIds.has(documentId));
      for (const document of documents) {
        await notifyMembers(document, "unknown", tx);
      }

      return { found: due.length, unknown: documents.length };
    });
    total += unknown;
    if (found < BATCH_SIZE) return total;
  }
}

const explainDeliveryProblem = (t: TranslationFunction, teamName: string) =>
  t`You get this email because you turned on "Delivery problems" for ${teamName}.`;

async function renderDeliveryProblem(
  t: TranslationFunction,
  teamName: string,
  documentId: string,
  status: DeliveryProblemData["status"]
): Promise<NotificationContent> {
  const [[document], deliveries] = await Promise.all([
    db
      .select({
        companyName: companies.name,
        direction: transmittedDocuments.direction,
        emailRecipients: transmittedDocuments.emailRecipients,
        parsed: transmittedDocuments.parsed,
        receiverId: transmittedDocuments.receiverId,
        senderId: transmittedDocuments.senderId,
        type: transmittedDocuments.type,
      })
      .from(transmittedDocuments)
      .leftJoin(companies, eq(companies.id, transmittedDocuments.companyId))
      .where(eq(transmittedDocuments.id, documentId)),
    db
      .select({
        address: documentDeliveries.address,
        failureCategory: documentDeliveries.failureCategory,
        status: documentDeliveries.status,
      })
      .from(documentDeliveries)
      .where(eq(documentDeliveries.transmittedDocumentId, documentId))
      .orderBy(desc(documentDeliveries.statusChangedAt)),
  ]);
  if (!document) {
    throw new Error("The document no longer exists");
  }

  const summary = getDocumentSummary(document);
  const name = [getDocumentTypeLabel(t, document.type), summary.number].filter(Boolean).join(" ");
  // An email can go to several addresses, so this names the ones with the problem
  const troubled = deliveries.filter((delivery) => delivery.status === (status === "failed" ? "failed" : "pending"));
  const recipient = [...new Set([summary.counterpartyName, ...troubled.map((delivery) => delivery.address)])]
    .filter((line) => line !== null)
    .slice(0, SHOWN_RECIPIENT_LINES);
  const failure = getDeliveryFailureText(t, troubled[0]?.failureCategory ?? "other");
  const isDeliveredElsewhere = deliveries.some((delivery) => delivery.status === "delivered");

  return {
    explanation: explainDeliveryProblem(t, teamName),
    eyebrow: status === "failed" ? t`Delivery failed` : t`Unknown outcome`,
    fields: [
      { label: t`Document`, value: name },
      ...(document.companyName ? [{ label: t`From`, value: document.companyName }] : []),
      ...(recipient.length > 0 ? [{ label: t`To`, value: recipient }] : []),
      ...(status === "failed" ? [{ label: t`Reason`, value: failure.title }] : []),
    ],
    link: { label: t`Open document`, url: appDocumentUrl(documentId) },
    summary:
      status === "unknown"
        ? t`After 4 hours we still have no confirmation, so we do not know whether the document arrived.`
        : isDeliveredElsewhere
          ? t`Another delivery of this document did arrive, so you may not have to do anything.`
          : failure.explanation,
    title:
      status === "unknown"
        ? t`No confirmation yet for ${name}`
        : isDeliveredElsewhere
          ? t`One delivery of ${name} failed`
          : recipient[0]
            ? t`${name} to ${recipient[0]} was not delivered`
            : t`${name} was not delivered`,
  };
}

/** Counts the problems as the overview does, and links to where they are listed. */
async function renderDeliveryProblems(
  { language, t, team }: NotificationRenderContext,
  problems: NotificationRecord<DeliveryProblemData>[]
): Promise<NotificationContent> {
  const total = formatNumber(problems.length, language);
  const failedCount = problems.filter(({ data }) => data.status === "failed").length;
  const unknownCount = problems.length - failedCount;
  const explanation = explainDeliveryProblem(t, team.name);
  if (unknownCount === 0) {
    return {
      explanation,
      eyebrow: t`Delivery failed`,
      link: { label: t`Open the full list`, url: appUrl("/documents?view=failed") },
      title: t`${total} deliveries failed`,
    };
  }
  if (failedCount === 0) {
    return {
      explanation,
      eyebrow: t`Unknown outcome`,
      link: { label: t`Open the full list`, url: appUrl("/documents?view=unknown") },
      summary: t`After 4 hours we still have no confirmation, so we do not know whether the documents arrived.`,
      title: t`${total} delivery outcomes unknown`,
    };
  }

  return {
    explanation,
    eyebrow: t`Delivery problems`,
    fields: [
      { label: t`Delivery failed`, value: formatNumber(failedCount, language) },
      { label: t`Unknown outcome`, value: formatNumber(unknownCount, language) },
    ],
    // The documents page shows one of the two at a time
    link: { label: t`Open the overview`, url: appUrl("/") },
    title: t`${total} delivery problems`,
  };
}

export function registerDeliveryProblemNotifications() {
  registerNotificationKind<DeliveryProblemData>({
    defaultChannels: [],
    kind: DELIVERY_PROBLEM_KIND,
    permission: "exchange.documents.read",
    preferenceScope: "team",
    render: ({ t, team }, { data, subject }) => renderDeliveryProblem(t, team.name, subject.id, data.status),
    renderGroup: renderDeliveryProblems,
    ui: {
      description: "Documents that failed, or have no outcome after 4 hours",
      group: "Problems",
      label: "Delivery problems",
    },
  });
}
