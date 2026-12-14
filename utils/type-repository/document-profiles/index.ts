import { normalizeProcessId } from "@peppol/utils/parsing/process-id";
import { resolvePeppolProcessIdCandidates } from "@peppol/utils/type-repository/document-formats";
import type { DocumentTypeKey } from "@peppol/utils/type-repository/document-types/keys";
import {
  resolveDocumentCodec,
  hasPeppolBinding,
} from "@peppol/utils/type-repository/document-profiles/registry";

export function getPeppolProfilePairs(options: {
  documentProfile: string;
  documentType: DocumentTypeKey;
  operation: "peppolSend" | "peppolReceive" | "verify";
  processId?: string;
  document?: unknown;
}) {
  const { documentProfile, documentType, operation, document } = options;
  const codec = resolveDocumentCodec(documentProfile, documentType, operation);
  if (!codec || !hasPeppolBinding(codec)) return [];

  const { peppol } = codec;
  const requested =
    options.processId === undefined ? undefined : normalizeProcessId(options.processId);
  let processes = peppol.supportedProcessIds;
  if (operation === "peppolReceive") {
    processes = peppol.smpRegistration?.map(({ processId }) => processId) ?? [];
  } else if (operation === "peppolSend" && document !== undefined) {
    processes = resolvePeppolProcessIdCandidates(codec, document);
  }

  return processes
    .filter((processId) => requested === undefined || processId === requested)
    .map((processId) => ({ docTypeId: peppol.docTypeId, processId }));
}
