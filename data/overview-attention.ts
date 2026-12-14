import { getTransmittedDocuments } from "@peppol/data/transmitted-documents";
import { countTeamRuleDeliveries, listTeamRuleDeliveries } from "@core/data/rules/team-deliveries";
import { UNKNOWN_OUTCOME_AFTER_MS } from "@peppol/lib/client/document-status";
import { getDocumentSummary } from "@peppol/lib/client/document-summary";

/**
 * How far back sends count. A send that failed long ago and was never sent
 * again would otherwise stay on the overview for good, with nothing to clear
 * it; the documents list keeps every one of them.
 */
export const ATTENTION_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const SAMPLE_SIZE = 3;

export type AttentionSample = {
  total: number;
  /** What the newest documents are about: their number and the other party. */
  first: { number: string | null; counterparty: string | null }[];
};

export type OverviewAttention = {
  failed: AttentionSample;
  unknownOutcome: AttentionSample;
};

/**
 * The sends of the last 30 days the overview asks the team to look at: those
 * that failed, and those whose outcome is still unknown after the time a
 * delivery usually takes. All companies when `companyIds` is empty.
 */
export async function getOverviewAttention(teamId: string, companyIds: string[]): Promise<OverviewAttention> {
  const now = Date.now();
  const from = new Date(now - ATTENTION_WINDOW_MS);
  const companyId = companyIds.length ? companyIds : undefined;
  const sample = async (filter: Parameters<typeof getTransmittedDocuments>[1]): Promise<AttentionSample> => {
    const { documents, total } = await getTransmittedDocuments(teamId, {
      ...filter,
      companyId,
      from,
      page: 1,
      limit: SAMPLE_SIZE,
      excludeAttachments: true,
    });
    return {
      total,
      first: documents.map((document) => {
        const summary = getDocumentSummary(document);
        return { number: summary.number, counterparty: summary.counterpartyName ?? summary.counterpartyAddress };
      }),
    };
  };
  const [failed, unknownOutcome] = await Promise.all([
    sample({ deliveryFailed: true }),
    sample({ deliveryStatus: "pending", to: new Date(now - UNKNOWN_OUTCOME_AFTER_MS) }),
  ]);
  return { failed, unknownOutcome };
}

export type FailedRuleDeliveries = {
  total: number;
  /** The rules of the newest failed deliveries. */
  first: { ruleName: string; target: string | null }[];
  /** Where the count starts; the delivery log link filters from here, so the rows match. */
  since: Date;
};

/**
 * The deliveries of the team's rules (webhooks and emails) of the last 30 days that
 * failed, whether or not they will be retried. Test deliveries do not count.
 */
export async function getFailedRuleDeliveries(teamId: string): Promise<FailedRuleDeliveries> {
  const since = new Date(Date.now() - ATTENTION_WINDOW_MS);
  const filter = { outcome: "failed" as const, test: false, since };
  const [total, { deliveries }] = await Promise.all([
    countTeamRuleDeliveries(teamId, filter),
    listTeamRuleDeliveries(teamId, filter, { limit: SAMPLE_SIZE }),
  ]);
  return {
    total,
    first: deliveries.map((delivery) => ({ ruleName: delivery.ruleName, target: delivery.target })),
    since,
  };
}
