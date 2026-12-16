import { peppolCodecs } from "@peppol/utils/type-repository/document-profiles/registry";
import { getPeppolCodecsForType } from "../document-formats";
import type { ReceivingCapability } from "./types";

export const receivingCapabilities: readonly ReceivingCapability[] =
  peppolCodecs.flatMap((codec) =>
    (codec.peppol.smpRegistration ?? []).map((registration) => ({
      formatKey: codec.key,
      docTypeId: codec.peppol.docTypeId,
      ...registration,
    })),
  );

export function getReceivingCapability(
  formatKey: string,
  processId: string,
): ReceivingCapability {
  const capability = receivingCapabilities.find(
    (candidate) =>
      candidate.formatKey === formatKey && candidate.processId === processId,
  );
  if (!capability) {
    throw new Error(
      `Receiving capability '${formatKey}' with process '${processId}' not found.`,
    );
  }
  return capability;
}

export function resolveDocTypeId(value: string): string {
  return getPeppolCodecsForType(value)[0]?.peppol.docTypeId ?? value;
}

export type { ReceivingCapability } from "./types";
