import type { Company } from "@peppol/data/companies";
import { normalizeProcessId } from "@peppol/utils/parsing/process-id";
import type { DocumentType } from "@peppol/utils/parsing/send-document";
import { hasPeppolBinding, resolveDocumentCodec } from "@peppol/utils/type-repository/document-profiles/registry";
import type { ProfileOperation } from "@peppol/utils/type-repository/document-profiles/catalogue";
import { isBillingDocumentTypeKey } from "@peppol/utils/type-repository/document-types/keys";
import { resolvePeppolProcessIdCandidates } from "@peppol/utils/type-repository/document-formats";
import { SendingFailure } from "./errors";
import { isFranceRegulatedSendingSupported } from "./france-regulated-guard";

export function invalidSelection(field: string, message: string): never {
  throw new SendingFailure({ [field]: [message] }, 400);
}

export function selectOutput(options: {
  documentType: DocumentType;
  operation: Extract<ProfileOperation, "generate" | "peppolSend" | "emailOnly" | "emailCopy" | "emailFallback">;
  documentProfile?: string;
  format?: "pdf";
  doctypeId?: string;
  processId?: string;
  document: unknown;
  company: Company;
  isPlayground: boolean;
}) {
  const { operation, documentProfile, documentType, format, doctypeId, processId, document, company, isPlayground } = options;
  const prefix = operation.startsWith("email") ? "email." : "";
  const field = prefix + "documentProfile";
  if (format && documentProfile) {
    invalidSelection(prefix + "format", "Choose either format or documentProfile for this output.");
  }
  if (!format && !documentProfile) return { kind: "automatic" } as const;
  if (doctypeId !== undefined) invalidSelection("doctypeId", "Omit doctypeId when selecting this output.");
  if (format) {
    if (!isBillingDocumentTypeKey(documentType)) invalidSelection(prefix + "format", "A visual PDF requires a JSON billing document.");
    if (processId !== undefined) invalidSelection("processId", "Omit processId for a PDF.");
    return { kind: "visual" } as const;
  }
  if (documentType === "xml" || !documentProfile) invalidSelection(field, "Raw XML cannot be converted to another profile.");
  const codec = resolveDocumentCodec(documentProfile, documentType, operation);
  if (!codec) invalidSelection(field, "Unsupported document profile for this document type and channel.");
  if (!hasPeppolBinding(codec)) {
    if (processId !== undefined) invalidSelection("processId", "Omit processId for standalone output.");
    return { kind: "hybrid" } as const;
  }

  const candidates = resolvePeppolProcessIdCandidates(codec, document);
  const process = processId !== undefined ? normalizeProcessId(processId) : candidates[0];
  if (!candidates.includes(process) || !codec.peppol.supportedProcessIds.includes(process)) {
    invalidSelection("processId", "This process does not match the selected profile and document.");
  }
  const docTypeId = codec.peppol.docTypeId;
  if (!isFranceRegulatedSendingSupported({ docTypeId, processId: process, company, isPlayground })) {
    invalidSelection(field, "The company is not set up for this profile and process.");
  }
  return { kind: "structured", codec } as const;
}
