import { DOCUMENT_COUNT_CAP, getTransmittedDocumentsFeed } from "@peppol/data/transmitted-documents";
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
  /** How many documents match, up to `DOCUMENT_COUNT_CAP`. */
  total: number;
  /** Whether more documents match than `total`. */
  isTotalCapped: boolean;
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
  const sample = async (filter: Parameters<typeof getTransmittedDocumentsFeed>[1]): Promise<AttentionSample> => {
    // Counted only up to a cap: an exact count of a large team's sends takes long
    // and says no more than "10,000+".
    const { documents, total, isTotalCapped } = await getTransmittedDocumentsFeed(teamId, {
      ...filter,
      companyId,
      from,
      limit: SAMPLE_SIZE,
      excludeAttachments: true,
    });
    return {
      total: total ?? 0,
      isTotalCapped,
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
