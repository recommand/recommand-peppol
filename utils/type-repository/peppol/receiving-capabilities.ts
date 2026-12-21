import {
  getPeppolCodecsForType,
  codecsWithPeppolBinding,
} from "@peppol/utils/type-repository/peppol/bindings";

export type ReceivingCapability = {
  formatKey: string;
  translatableTitle: string;
  docTypeId: string;
  processId: string;
};

export const receivingCapabilities: readonly ReceivingCapability[] = codecsWithPeppolBinding.flatMap((codec) =>
  (codec.peppol.smpRegistration ?? []).map((registration) => ({
    formatKey: codec.key,
    docTypeId: codec.peppol.docTypeId,
    ...registration,
  })),
);

export function getReceivingCapability(formatKey: string, processId: string): ReceivingCapability {
  const capability = receivingCapabilities.find(
    (candidate) => candidate.formatKey === formatKey && candidate.processId === processId,
  );
  if (!capability) {
    throw new Error(`Receiving capability '${formatKey}' with process '${processId}' not found.`);
  }
  return capability;
}

export function resolveDocTypeId(value: string): string {
  return getPeppolCodecsForType(value)[0]?.peppol.docTypeId ?? value;
}
