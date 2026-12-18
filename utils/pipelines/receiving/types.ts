import type { Company } from "@peppol/data/companies";
import type { OriginalPayloadContainerFormat } from "@peppol/data/offload/storage";
import type { AnyCodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";
import type {
  AnyDocumentType,
  DocumentTypeKey,
} from "@peppol/utils/type-repository/document-types/types";

export type ReceivingPipelineInput = {
  senderId: string;
  receiverId: string;
  docTypeId: string;
  processId: string;
  countryC1: string;
  body: BodyInit;
  contentType?: string;
  skipBilling?: boolean;
  useTestNetwork?: boolean;
  playgroundTeamId?: string;
  /**
   * Whether the document is announced: its event runs the team's rules and webhooks,
   * and its notification emails go out. A playground simulation can leave this out,
   * so nothing reaches the integrator. Defaults to true.
   */
  announce?: boolean;
  as4MessageId?: string | null;
  as4ConversationId?: string | null;
  sbdhInstanceIdentifier?: string | null;
  apTransactionId?: string | null;
};

export type ReceivingPipelineResult = {
  transmittedDocumentId: string;
  /** The event types published for the document, which is none when it was not announced. */
  publishedEventTypes: string[];
};

export type IncomingDocumentInput = {
  body: BodyInit;
  contentType?: string;
  docTypeId: string;
  processId: string;
  company: Company;
  senderId: string;
};

export type IncomingOriginalPayload = {
  content: Buffer;
  containerFormat: Exclude<OriginalPayloadContainerFormat, "none">;
};

export type PreparedIncomingPayload = {
  codec: AnyCodecWithPeppolBinding | undefined;
  xmlDocument: string;
  originalPayload: IncomingOriginalPayload | null;
};

export type PreparedIncomingDocument = {
  documentType: AnyDocumentType | undefined;
  type: DocumentTypeKey | "unknown";
  probableType: DocumentTypeKey | "unknown";
  parsedDocument: any;
  xmlDocument: string;
  originalPayload: IncomingOriginalPayload | null;
};
