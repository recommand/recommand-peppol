import { z } from "zod";
import { fetchArratechJson, getArratechConfig } from "@peppol/data/at/client";

const transactionEnvelope = z.object({
  id: z.string(),
  apId: z.string().nullish(),
  docInstanceId: z.string().min(1).nullish(),
});

export async function resolveArratechEnvelope(transactionId: string, useTestNetwork: boolean) {
  const { orgId, apRef } = getArratechConfig(useTestNetwork);
  const transaction = await fetchArratechJson<unknown>(
    `/orgs/${orgId}/transactions/${encodeURIComponent(transactionId)}`,
    { useTestNetwork, signal: AbortSignal.timeout(5000) },
  );
  const { id, apId, docInstanceId } = transactionEnvelope.parse(transaction);
  if (id !== transactionId || (apId != null && apId !== apRef)) return;
  return docInstanceId ?? undefined;
}
