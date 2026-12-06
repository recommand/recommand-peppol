import {
  documentFormats,
  getDocumentFormatsByDocumentTypeKey,
} from "../document-formats";
import type { ReceivingCapability } from "./types";

export const receivingCapabilities: readonly ReceivingCapability[] =
  documentFormats.flatMap((format) =>
    (format.smpRegistration ?? []).map((registration) => ({
      formatKey: format.key,
      docTypeId: format.docTypeId,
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
  return getDocumentFormatsByDocumentTypeKey(value)[0]?.docTypeId ?? value;
}

export type { ReceivingCapability } from "./types";
