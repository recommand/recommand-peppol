import { writeAuditEvent } from "@core/lib/audit";
import { publishEvent } from "@core/data/rules/events";
import type { Tx } from "@core/data/rules/db";
import {
  getAccessPointProvider,
  type SendAs4Response,
} from "@peppol/data/access-point-providers";
import { sendDocumentEmail } from "@peppol/data/email/send-email";
import {
  newDeliveryId,
  sendDocumentEmails,
  type DocumentEmailSender,
} from "@peppol/data/email/send-document-emails";
import {
  resolveDocumentParsedWithAttachments,
  resolveDocumentXml,
} from "@peppol/data/offload/storage";
import { isBillableDocument } from "@peppol/utils/type-repository/document-types/billing";
import { accessPointConfirmsDeliveryOnSend } from "@peppol/data/peppol-providers";
import type { AccessPointProviderId } from "@peppol/data/peppol-providers";
import { playgroundEmailSender } from "@peppol/data/playground/email";
import { getPlaygroundMemberAddresses } from "@peppol/data/playground/email-db";
import {
  PlaygroundDocumentNotSupportedError,
  PlaygroundRecipientNotFoundError,
  simulateSendAs4,
} from "@peppol/data/playground/simulate-ap";
import { isParticipantUnregistered } from "@peppol/data/recipient";
import { recordUsageEvents } from "@peppol/data/usage";
import { usageEventId } from "@peppol/data/usage-event-id";
import { documentDeliveries, transmittedDocuments } from "@peppol/db/schema";
import type { ParsedDocument } from "@peppol/utils/document-filename";
import type { StoredDocumentType } from "@peppol/utils/type-repository/document-types/types";
import { db } from "@recommand/db";
import { and, eq } from "drizzle-orm";
import { storedEmailContent } from "./email-content";
import { applyStagedDeliveryReports, selectDeliveryRows } from "./index";
import {
  deliveryRetryability,
  EMAIL_DELIVERY_PROVIDER,
  toDeliverySummary,
  type DeliveryFailure,
  type DeliveryNotRetryableReason,
  type DeliveryStatus,
  type DeliverySummary,
} from "./model";

// Retrying a delivery sends a document again over the channel of one of its
// deliveries, to the same address, as a new delivery of the same document. The
// document keeps its id, number and content; the stored XML is what goes out. A
// retry never triggers the email fallback: it is a delivery of its own, and the
// sender chose its channel. It is billed like a send's transmission, once the
// channel accepted it, unless support started it or the team is a playground.

/** Who started a retry. A support retry is never billed. */
export type RetryStarter =
  | { kind: "member"; userId: string }
  | { kind: "apiKey"; apiKeyId: string; userId?: string | null }
  | { kind: "support"; userId?: string | null };

export type RetryDeliveryInput = {
  teamId: string;
  documentId: string;
  deliveryId: string;
  company: { id: string; country: string; accessPointProvider: AccessPointProviderId };
  team: { isPlayground: boolean; useTestNetwork: boolean };
  starter: RetryStarter;
};

export type RetryDeliveryResult =
  | { kind: "not_found" }
  | { kind: "not_retryable"; status: DeliveryStatus; reason: DeliveryNotRetryableReason }
  /** The document has no stored content to send again. */
  | { kind: "no_content" }
  | { kind: "retried"; documentId: string; delivery: DeliverySummary };

/** What a retry needs from the channels; the access points and the mail service in production. */
export type RetryChannels = {
  sendAs4(provider: AccessPointProviderId, options: Parameters<ReturnType<typeof getAccessPointProvider>["sendAs4"]>[0]): Promise<SendAs4Response>;
  simulateSendAs4(options: Parameters<typeof simulateSendAs4>[0]): Promise<unknown>;
  isRecipientUnregistered(options: { recipientAddress: string; useTestNetwork: boolean }): Promise<boolean>;
  sendEmail(options: Parameters<typeof sendDocumentEmail>[0]): Promise<{ messageId: string | null }>;
  playgroundMemberAddresses(teamId: string): Promise<string[]>;
};

export const productionRetryChannels: RetryChannels = {
  sendAs4: (provider, options) => getAccessPointProvider(provider).sendAs4(options),
  simulateSendAs4,
  isRecipientUnregistered: isParticipantUnregistered,
  sendEmail: sendDocumentEmail,
  playgroundMemberAddresses: getPlaygroundMemberAddresses,
};

const UNKNOWN_FAILURE =
  "No additional context available, please contact support@recommand.eu if you could use our help.";

type RetryOutcome = {
  deliveryId: string;
  status: DeliveryStatus;
  failure: DeliveryFailure | null;
  provider: string | null;
  providerTransactionId: string | null;
  /** The channel accepted the transmission, so it is billed. */
  accepted: boolean;
  /** The channel may have taken it although the send failed; it is left pending with an unknown outcome. */
  outcomeUnknown: boolean;
  references?: {
    peppolMessageId: string | null;
    peppolConversationId: string | null;
    envelopeId: string | null;
    receivedPeppolSignalMessage: string | null;
  };
};

/**
 * Retries one delivery of an outgoing document of the team. Returns why it did not
 * when the document or delivery is not the team's, the delivery cannot be retried
 * right now, or the document has nothing stored to send.
 */
export async function retryDocumentDelivery(
  input: RetryDeliveryInput,
  channels: RetryChannels = productionRetryChannels
): Promise<RetryDeliveryResult> {
  const [document] = await db
    .select()
    .from(transmittedDocuments)
    .where(
      and(
        eq(transmittedDocuments.id, input.documentId),
        eq(transmittedDocuments.teamId, input.teamId),
        eq(transmittedDocuments.direction, "outgoing")
      )
    )
    .limit(1);
  if (!document) {
    return { kind: "not_found" };
  }
  const rows = await selectDeliveryRows([document.id]);
  const target = rows.find((row) => row.id === input.deliveryId);
  if (!target) {
    return { kind: "not_found" };
  }
  const retry = deliveryRetryability(target, rows);
  if (!retry.retryable) {
    return { kind: "not_retryable", status: target.status, reason: retry.reason };
  }

  const xml = await resolveDocumentXml(document);
  if (target.channel === "peppol" && !xml?.trim()) {
    return { kind: "no_content" };
  }

  const outcome =
    target.channel === "peppol"
      ? await retryPeppol(input, document, target.address, xml!, channels)
      : await retryEmail(input, document, target.address, xml, channels);

  const deliveryRow: typeof documentDeliveries.$inferInsert = {
    id: outcome.deliveryId,
    transmittedDocumentId: document.id,
    teamId: document.teamId,
    companyId: document.companyId,
    channel: target.channel,
    address: target.address,
    status: outcome.status,
    statusChangedAt: new Date(),
    failureCategory: outcome.failure?.category ?? null,
    failureMessage: outcome.failure?.message ?? null,
    failureProviderCode: outcome.failure?.providerCode ?? null,
    provider: outcome.provider,
    providerTransactionId: outcome.providerTransactionId,
    useTestNetwork: input.team.useTestNetwork,
    // A transmission whose outcome is unknown is not asked about: there is no
    // reference to ask with. It is recorded as having an unknown outcome straight away.
    reconciliationEndedAt: outcome.outcomeUnknown ? new Date() : null,
    ...(outcome.references ?? {}),
    retryOfDeliveryId: target.id,
    startedByUserId: input.starter.kind === "member" ? input.starter.userId : input.starter.userId ?? null,
    startedByApiKeyId: input.starter.kind === "apiKey" ? input.starter.apiKeyId : null,
    startedBySupport: input.starter.kind === "support",
  };

  const billed =
    outcome.accepted &&
    input.starter.kind !== "support" &&
    !input.team.isPlayground &&
    isBillableDocument(document.type, document.parsed);

  await db.transaction(async (tx) => {
    await tx.insert(documentDeliveries).values(deliveryRow);
    if (target.channel === "peppol" && outcome.status !== "failed" && !document.sentOverPeppol) {
      await tx
        .update(transmittedDocuments)
        .set({ sentOverPeppol: true })
        .where(eq(transmittedDocuments.id, document.id));
    }
    if (billed) {
      await recordUsageEvents(
        [
          {
            id: usageEventId({
              transmittedDocumentId: document.id,
              direction: "outgoing",
              channel: target.channel,
              ...(target.channel === "email" ? { recipient: target.address } : {}),
              deliveryId: outcome.deliveryId,
            }),
            teamId: document.teamId,
            companyId: document.companyId,
            direction: "outgoing",
            transmittedDocumentId: document.id,
            type: target.channel,
          },
        ],
        tx
      );
    }
    await publishCreatedDeliveryEvent(tx, document, deliveryRow, outcome);
  });

  await writeAuditEvent({
    action: "create",
    subsystem: "peppol.documents",
    objectType: "peppol.document",
    objectId: document.id,
    teamId: document.teamId,
    actorUserId: input.starter.kind === "member" ? input.starter.userId : input.starter.userId ?? null,
    actorApiKeyId: input.starter.kind === "apiKey" ? input.starter.apiKeyId : null,
    reasonCode: "delivery_retried",
    outcome: outcome.status === "failed" ? "failed" : "allowed",
    metadata: {
      deliveryId: outcome.deliveryId,
      retryOfDeliveryId: target.id,
      channel: target.channel,
      status: outcome.status,
      billed,
      support: input.starter.kind === "support",
      failureCategory: outcome.failure?.category ?? null,
    },
  });

  // A provider may have reported on the transmission before its delivery was written.
  if (outcome.provider && outcome.providerTransactionId) {
    await applyStagedDeliveryReports([
      { id: outcome.deliveryId, provider: outcome.provider, providerTransactionId: outcome.providerTransactionId },
    ]);
  }

  const written = await selectDeliveryRows([document.id]);
  const created = written.find((row) => row.id === outcome.deliveryId)!;
  return {
    kind: "retried",
    documentId: document.id,
    delivery: toDeliverySummary(created, document, written),
  };
}

type RetryDocument = typeof transmittedDocuments.$inferSelect;

async function retryPeppol(
  input: RetryDeliveryInput,
  document: RetryDocument,
  address: string,
  xml: string,
  channels: RetryChannels
): Promise<RetryOutcome> {
  const deliveryId = newDeliveryId();
  const refused = (failure: DeliveryFailure): RetryOutcome => ({
    deliveryId,
    status: "failed",
    failure,
    provider: null,
    providerTransactionId: null,
    accepted: false,
    outcomeUnknown: false,
  });
  const simulated = input.team.isPlayground && !input.team.useTestNetwork;

  // The network's own answer that the participant does not exist is all an access
  // point would find out as well. A simulated playground answers for its own companies.
  if (
    !simulated &&
    (await channels.isRecipientUnregistered({ recipientAddress: address, useTestNetwork: input.team.useTestNetwork }))
  ) {
    return refused({
      category: "recipient_not_found",
      message: `Recipient ${address} is not registered on the Peppol ${input.team.useTestNetwork ? "test network" : "network"}.`,
      providerCode: null,
    });
  }

  const as4 = {
    senderId: document.senderId,
    receiverId: address,
    docTypeId: document.docTypeId,
    processId: document.processId,
    countryC1: input.company.country,
    body: xml,
    contentType: "application/xml",
  };

  if (simulated) {
    try {
      await channels.simulateSendAs4({ ...as4, playgroundTeamId: input.teamId });
      return {
        deliveryId,
        status: "delivered",
        failure: null,
        provider: null,
        providerTransactionId: null,
        accepted: true,
        outcomeUnknown: false,
      };
    } catch (error) {
      const category =
        error instanceof PlaygroundRecipientNotFoundError
          ? "recipient_not_found"
          : error instanceof PlaygroundDocumentNotSupportedError
            ? "document_not_supported"
            : "transport";
      return refused({ category, message: error instanceof Error ? error.message : UNKNOWN_FAILURE, providerCode: null });
    }
  }

  const response = await channels.sendAs4(input.company.accessPointProvider, {
    ...as4,
    useTestNetwork: input.team.useTestNetwork,
  });
  const references = {
    peppolMessageId: response.peppolMessageId,
    peppolConversationId: response.peppolConversationId,
    envelopeId: response.sbdhInstanceIdentifier,
    receivedPeppolSignalMessage: response.receivedPeppolSignalMessage,
  };
  if (!response.ok) {
    if (response.outcomeUnknown) {
      return {
        deliveryId,
        status: "pending",
        failure: null,
        provider: input.company.accessPointProvider,
        providerTransactionId: response.apTransactionId ?? null,
        accepted: false,
        outcomeUnknown: true,
        references,
      };
    }
    return {
      ...refused({
        category: response.sendingException?.category ?? "transport",
        message: response.sendingException?.message ?? UNKNOWN_FAILURE,
        providerCode: null,
      }),
      references,
    };
  }
  return {
    deliveryId,
    status: accessPointConfirmsDeliveryOnSend(input.company.accessPointProvider) ? "delivered" : "pending",
    failure: null,
    provider: input.company.accessPointProvider,
    providerTransactionId: response.apTransactionId ?? null,
    accepted: true,
    outcomeUnknown: false,
    references,
  };
}

async function retryEmail(
  input: RetryDeliveryInput,
  document: RetryDocument,
  address: string,
  xml: string | null,
  channels: RetryChannels
): Promise<RetryOutcome> {
  const parsed = (await resolveDocumentParsedWithAttachments(document)) as ParsedDocument | null;
  // The message the send wrote: its subject, body and reply-to, or the defaults for
  // a document sent before those were kept.
  const content = storedEmailContent(document) ?? {};
  const mail: DocumentEmailSender = ({ to, metadata }) =>
    channels.sendEmail({
      to,
      xmlDocument: xml,
      type: document.type as StoredDocumentType,
      parsedDocument: parsed ?? null,
      isPlayground: input.team.isPlayground,
      subject: content.subject,
      htmlBody: content.htmlBody,
      replyTo: content.replyTo,
      metadata,
    });
  const send = input.team.isPlayground
    ? playgroundEmailSender(await channels.playgroundMemberAddresses(input.teamId), mail)
    : mail;
  const outcome = await sendDocumentEmails({ documentId: document.id, recipients: [address], send });
  const sent = outcome.sent[0];
  if (sent) {
    return {
      deliveryId: sent.deliveryId,
      status: sent.simulated ? "delivered" : "pending",
      failure: null,
      provider: sent.simulated ? null : EMAIL_DELIVERY_PROVIDER,
      providerTransactionId: sent.simulated ? null : sent.providerMessageId,
      accepted: true,
      outcomeUnknown: false,
    };
  }
  const failed = outcome.failed[0]!;
  return {
    deliveryId: failed.deliveryId,
    status: "failed",
    failure: { category: "transport", message: failed.message, providerCode: null },
    provider: EMAIL_DELIVERY_PROVIDER,
    providerTransactionId: null,
    accepted: false,
    outcomeUnknown: false,
  };
}

/**
 * Tells the document's owner about the new delivery, as the email fallback does: a
 * status change from nothing to the status it starts with. A retry that settles
 * later is told about again when it does.
 */
async function publishCreatedDeliveryEvent(
  tx: Tx,
  document: RetryDocument,
  delivery: typeof documentDeliveries.$inferInsert,
  outcome: RetryOutcome
) {
  await publishEvent("peppol.document.delivery_status.v1", {
    teamId: document.teamId,
    aggregateType: "peppol.document",
    aggregateId: document.id,
    idempotencyKey: `peppol.document.delivery_status:${outcome.deliveryId}:${outcome.status}`,
    payload: {
      companyId: document.companyId,
      docType: document.type,
      senderId: document.senderId,
      receiverId: document.receiverId,
      envelopeId: outcome.references?.envelopeId ?? document.envelopeId,
      deliveryId: outcome.deliveryId,
      channel: delivery.channel,
      address: delivery.address,
      status: outcome.status,
      previousStatus: null,
      failure: outcome.failure,
    },
    tx,
  });
}
