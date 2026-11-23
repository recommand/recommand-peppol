import type { Company } from "@peppol/data/companies";
import { normalizeProcessId } from "@peppol/utils/parsing/process-id";
import type { DocumentType } from "@peppol/utils/parsing/send-document";
import { resolveDocumentCodec } from "@peppol/utils/type-repository/document-profiles";
import type { ProfileOperation } from "@peppol/utils/type-repository/document-profiles/catalogue";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import { hasPeppolBinding, resolvePeppolProcessIdCandidates } from "@peppol/utils/type-repository/peppol";
import { SendingFailure } from "./errors";
import { isSendingSupported } from "./sending-policy";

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
    if (!getDocumentType(documentType)?.pdfGeneration) invalidSelection(prefix + "format", "A visual PDF requires a JSON billing document, order or despatch advice.");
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
  if (!isSendingSupported({ docTypeId, processId: process, company, isPlayground })) {
    invalidSelection(field, "The company is not set up for this profile and process.");
  }
  return { kind: "structured", codec } as const;
}
