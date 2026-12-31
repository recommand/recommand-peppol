import type { Company } from "@peppol/data/companies";
import { usageEventId, type UsageChannel } from "@peppol/data/usage-event-id";
import type { SendAs4Response } from "@peppol/data/access-point-providers";
import {
  EMAIL_DELIVERY_PROVIDER,
  type DeliveryFailure,
  type DeliveryStatus,
} from "@peppol/data/deliveries/model";
import type { EmailFallbackRequest } from "@peppol/data/deliveries/email-fallback";
import type { DocumentEmailContent } from "@peppol/data/deliveries/email-content";
import type { StoredEmailFiles } from "@peppol/data/deliveries/email-files";
import type {
  FailedDocumentEmail,
  SentDocumentEmail,
} from "@peppol/data/email/send-document-emails";
import { accessPointConfirmsDeliveryOnSend } from "@peppol/data/peppol-providers";
import {
  parsedHasAttachments,
  type OriginalPayloadContainerFormat,
} from "@peppol/data/offload/storage";
import type {
  documentDeliveries,
  transferEvents,
  transmittedDocuments,
} from "@peppol/db/schema";
import type { ParsedDocument } from "@peppol/utils/document-filename";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import type { ParsedOrUnknownDocumentType } from "@peppol/utils/type-repository/document-types/types";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import { isBillableDocument } from "@peppol/utils/type-repository/document-types/billing";
import type { ValidationResponse } from "@peppol/types/validation";

/**
 * How an outgoing document left the platform. Peppol documents are transmitted to a
 * recipient (over AS4, over email, or both); reports are filed with a tax
 * administration and have no recipient, no XML, and no AS4 response.
 */
export type OutgoingDocumentDelivery =
  | {
      kind: "peppol";
      sentPeppol: boolean;
      emailRecipients: string[];
      /**
       * What the mail service recorded for the messages behind `emailRecipients`:
       * the delivery each was sent as and the service's id for it, which its later
       * reports are matched on. Absent for documents recorded before message ids
       * were kept, whose email deliveries carry no reference.
       */
      emailMessages?: SentDocumentEmail[];
      /**
       * The addresses the mail service refused in the send itself, with its reason.
       * They are not in `emailRecipients`, which lists what went out, but each is
       * a failed email delivery of the document.
       */
      emailFailures?: FailedDocumentEmail[];
      as4Response: SendAs4Response | null;
      /**
       * Why the Peppol transmission was refused, when it was and the document was
       * still stored because an email fallback applied. Null or absent when the
       * document went over Peppol or was never addressed on the network.
       */
      peppolFailure?: DeliveryFailure | null;
      /**
       * The email to send if the transmission fails after the access point accepted
       * it, kept with the document until the outcome is known. Null when no such
       * email was asked for, or when it went out in the send itself.
       */
      emailFallback?: EmailFallbackRequest | null;
      /**
       * The subject, body and reply-to of the email the send asked for, for a retry
       * of an email delivery. Null or absent when it asked for no email.
       */
      emailContent?: DocumentEmailContent | null;
      /** The files made for that email, when it does not carry the stored document. */
      emailFiles?: Attachment[];
    }
  | {
      kind: "reporting";
      externalReferenceId: string;
    };

export type OutgoingDocumentPayload = {
  senderId: string;
  receiverId: string | null;
  docTypeId: string;
  processId: string;
  countryC1: string;
  type: ParsedOrUnknownDocumentType;
  parsed: ParsedDocument | null;
  xml: string | null;
  validation?: ValidationResponse;
};

export type OutgoingDocumentStorage = {
  createdAt: Date;
  s3KeyPrefix: string | null;
  originalPayloadLocation: "none" | "s3";
  originalPayloadContainerFormat: OriginalPayloadContainerFormat;
  emailFiles?: StoredEmailFiles;
};

/**
 * Normalizes a delivery into the fields the row, the event and the audit trail all
 * need, so the two delivery kinds are interpreted in exactly one place.
 */
export function deliveryFacts(delivery: OutgoingDocumentDelivery) {
  const isReporting = delivery.kind === "reporting";
  const as4Response = isReporting ? null : delivery.as4Response;
  const emailRecipients = isReporting ? [] : delivery.emailRecipients;

  return {
    isReporting,
    emailRecipients,
    sentOverPeppol: isReporting ? false : delivery.sentPeppol,
    pendingHandover: !isReporting && !delivery.sentPeppol && !!delivery.emailFallback,
    sentOverEmail: emailRecipients.length > 0,
    externalReferenceId: isReporting ? delivery.externalReferenceId : null,
    peppolMessageId: as4Response?.peppolMessageId ?? null,
    peppolConversationId: as4Response?.peppolConversationId ?? null,
    receivedPeppolSignalMessage: as4Response?.receivedPeppolSignalMessage ?? null,
    envelopeId: as4Response?.sbdhInstanceIdentifier ?? null,
    apTransactionId: as4Response?.apTransactionId ?? null,
    peppolFailure: isReporting ? null : delivery.peppolFailure ?? null,
    emailFallback: isReporting ? null : delivery.emailFallback ?? null,
    emailContent: isReporting ? null : delivery.emailContent ?? null,
    emailFiles: isReporting ? undefined : delivery.emailFiles,
    emailMessages: isReporting ? [] : delivery.emailMessages ?? [],
    emailFailures: isReporting ? [] : delivery.emailFailures ?? [],
  };
}

/**
 * Builds the transmitted document row for an outgoing document. Kept separate from
 * the write so the row shape can be asserted without a database.
 */
export function buildOutgoingDocumentRow(options: {
  id: string;
  teamId: string;
  company: Company;
  document: OutgoingDocumentPayload;
  delivery: OutgoingDocumentDelivery;
  storage: OutgoingDocumentStorage;
}): typeof transmittedDocuments.$inferInsert {
  const { id, teamId, company, document, storage } = options;
  const facts = deliveryFacts(options.delivery);
  const documentType = getDocumentType(document.type);
  const counterparties = documentType && document.parsed
    ? documentType.extractCounterparties(document.parsed)
    : { senderName: null, receiverName: null };
  const documentNumber = documentType && document.parsed
    ? documentType.extractDocumentNumber(document.parsed)
    : null;
  const documentSearchableText = documentType && document.parsed
    ? documentType.extractSearchableText(document.parsed)
    : "";
  const searchText = [
    id,
    document.senderId,
    document.receiverId,
    document.docTypeId,
    document.processId,
    document.countryC1,
    documentSearchableText,
  ]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ");

  return {
    id,
    teamId,
    companyId: company.id,
    createdAt: storage.createdAt,
    direction: "outgoing",
    senderId: document.senderId,
    receiverId: document.receiverId,
    docTypeId: document.docTypeId,
    processId: document.processId,
    countryC1: document.countryC1,
    accessPointProvider: company.accessPointProvider,
    smpProvider: company.smpProvider,
    xml: document.xml,
    xmlLocation: document.xml != null ? "db" : "none",
    attachmentsLocation: parsedHasAttachments(document.parsed) ? "db" : "none",
    originalPayloadLocation: storage.originalPayloadLocation,
    originalPayloadContainerFormat: storage.originalPayloadContainerFormat,
    s3KeyPrefix: storage.s3KeyPrefix,

    sentOverPeppol: facts.sentOverPeppol,
    sentOverEmail: facts.sentOverEmail,
    emailRecipients: facts.emailRecipients,
    emailFallback: facts.emailFallback,
    emailContent: storage.emailFiles ? { ...facts.emailContent, files: storage.emailFiles } : facts.emailContent,

    type: document.type,
    parsed: document.parsed,
    validation: document.validation,
    ...counterparties,
    documentNumber,
    searchText,

    peppolMessageId: facts.peppolMessageId,
    peppolConversationId: facts.peppolConversationId,
    receivedPeppolSignalMessage: facts.receivedPeppolSignalMessage,
    envelopeId: facts.envelopeId,
    apTransactionId: facts.apTransactionId,
    externalReferenceId: facts.externalReferenceId,
  };
}

/**
 * Builds the billable transfer events for an outgoing document: one per Peppol
 * transmission, one per email recipient, and one per filed report. A document
 * that is not billable (a transport receipt, a platform-level lifecycle status)
 * produces none, however it left the platform.
 */
export function buildOutgoingTransferEvents(options: {
  teamId: string;
  companyId: string;
  transmittedDocumentId: string;
  document: Pick<OutgoingDocumentPayload, "type" | "parsed">;
  delivery: OutgoingDocumentDelivery;
}): (typeof transferEvents.$inferInsert)[] {
  if (!isBillableDocument(options.document.type, options.document.parsed)) {
    return [];
  }
  const facts = deliveryFacts(options.delivery);
  const base = {
    teamId: options.teamId,
    companyId: options.companyId,
    direction: "outgoing",
    transmittedDocumentId: options.transmittedDocumentId,
  } as const;

  const events: (typeof transferEvents.$inferInsert)[] = [];
  const id = (channel: UsageChannel, recipient?: string, occurrence?: number) =>
    usageEventId({
      transmittedDocumentId: options.transmittedDocumentId,
      direction: "outgoing",
      channel,
      recipient,
      occurrence,
    });
  if (facts.sentOverPeppol) {
    events.push({ ...base, id: id("peppol"), type: "peppol" });
  }
  const occurrences = new Map<string, number>();
  for (const recipient of facts.emailRecipients) {
    const key = recipient.trim().toLowerCase();
    const occurrence = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key, occurrence);
    events.push({ ...base, id: id("email", recipient, occurrence), type: "email" });
  }
  if (facts.isReporting) {
    events.push({ ...base, id: id("reporting"), type: "reporting" });
  }
  return events;
}

/**
 * Builds the delivery rows for an outgoing document: one `peppol` delivery when the
 * document was addressed on the network, and one `email` delivery per address it
 * was mailed to. A filed report has no recipient and gets none.
 *
 * A Peppol delivery starts out `delivered` when the access point returned the
 * recipient's receipt in the send itself, which our own access point and a
 * simulated send both do, and `pending` when the access point only reports the
 * outcome later. A transmission that was refused before it left, with the document
 * stored because an email fallback applied, is a `failed` delivery with the reason
 * the refusal gave. Email deliveries start out `pending`: the mail service accepted
 * the message, and reports its arrival or bounce later under the message id and
 * delivery id the message was sent with. A message a playground simulated never
 * reached the mail service, so like a simulated transmission it is `delivered`
 * without a provider. An address the mail service refused in the
 * send is a `failed` email delivery with the service's reason, as it would be had
 * the refusal come from the deferred fallback.
 */
export function buildOutgoingDocumentDeliveries(options: {
  transmittedDocumentId: string;
  teamId: string;
  company: Pick<Company, "id" | "accessPointProvider">;
  document: Pick<OutgoingDocumentPayload, "receiverId">;
  delivery: OutgoingDocumentDelivery;
  useTestNetwork: boolean;
  now?: Date;
}): (typeof documentDeliveries.$inferInsert)[] {
  const { company, document, useTestNetwork } = options;
  const now = options.now ?? new Date();
  const facts = deliveryFacts(options.delivery);
  if (facts.isReporting) {
    return [];
  }

  const base = {
    transmittedDocumentId: options.transmittedDocumentId,
    teamId: options.teamId,
    companyId: company.id,
    statusChangedAt: now,
    useTestNetwork,
  };

  const rows: (typeof documentDeliveries.$inferInsert)[] = [];
  if (document.receiverId) {
    // A transmission the access point recorded has a transaction of its own; a
    // simulated one has neither a transaction nor a provider.
    const transmitted = options.delivery.kind === "peppol" && options.delivery.as4Response !== null;
    let status: DeliveryStatus;
    if (facts.pendingHandover) {
      status = "pending";
    } else if (!facts.sentOverPeppol) {
      status = "failed";
    } else if (transmitted && !accessPointConfirmsDeliveryOnSend(company.accessPointProvider)) {
      status = "pending";
    } else {
      status = "delivered";
    }
    const failure = status === "failed" ? facts.peppolFailure ?? { category: "other", message: null, providerCode: null } : null;
    rows.push({
      ...base,
      channel: "peppol",
      address: document.receiverId,
      status,
      failureCategory: failure?.category ?? null,
      failureMessage: failure?.message ?? null,
      failureProviderCode: failure?.providerCode ?? null,
      provider: transmitted ? company.accessPointProvider : null,
      providerTransactionId: facts.apTransactionId,
      // The receipt stays on the document only, which keeps those of its first
      // transmission; a retry records its own (see data/deliveries/retry).
      peppolMessageId: facts.peppolMessageId,
      peppolConversationId: facts.peppolConversationId,
      envelopeId: facts.envelopeId,
    });
  }
  // Each message was sent as one delivery; the same address mailed twice is two
  // messages and two deliveries, matched in order.
  const messages = [...facts.emailMessages];
  for (const address of facts.emailRecipients) {
    const at = messages.findIndex((message) => message.address === address);
    const message = at === -1 ? null : messages.splice(at, 1)[0]!;
    const mailed = message !== null && !message.simulated;
    rows.push({
      ...base,
      ...(message ? { id: message.deliveryId } : {}),
      channel: "email",
      address,
      status: message?.simulated ? "delivered" : "pending",
      provider: mailed ? EMAIL_DELIVERY_PROVIDER : null,
      providerTransactionId: mailed ? message.providerMessageId : null,
    });
  }
  for (const refused of facts.emailFailures) {
    rows.push({
      ...base,
      id: refused.deliveryId,
      channel: "email",
      address: refused.address,
      status: "failed",
      failureCategory: "transport",
      failureMessage: refused.message,
      failureProviderCode: null,
      provider: EMAIL_DELIVERY_PROVIDER,
      providerTransactionId: null,
    });
  }
  return rows;
}
