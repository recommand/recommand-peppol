import type { Tx } from "@core/data/rules/db";
import { publishEvent } from "@core/data/rules/events";
import { db } from "@recommand/db";
import { eq } from "drizzle-orm";
import type { DeliveryStatus } from "@peppol/data/deliveries/model";
import { resolveDocumentParsedWithAttachments, resolveDocumentXml } from "@peppol/data/offload/storage";
import { companies, transmittedDocuments } from "@peppol/db/schema";
import { sendSystemAlert } from "@peppol/utils/system-notifications/telegram";

export const sentDocumentFields = {
  id: transmittedDocuments.id,
  teamId: transmittedDocuments.teamId,
  companyId: transmittedDocuments.companyId,
  type: transmittedDocuments.type,
  senderId: transmittedDocuments.senderId,
  receiverId: transmittedDocuments.receiverId,
  peppolMessageId: transmittedDocuments.peppolMessageId,
  peppolConversationId: transmittedDocuments.peppolConversationId,
  envelopeId: transmittedDocuments.envelopeId,
  countryC1: transmittedDocuments.countryC1,
};

type SentDocument = Pick<typeof transmittedDocuments.$inferSelect, keyof typeof sentDocumentFields>;

export async function publishDocumentSent(
  document: SentDocument,
  deliveryStatus: DeliveryStatus | null,
  snapshot: { parsed: unknown; xml: string | null },
  tx?: Tx,
) {
  await publishEvent("peppol.document.sent.v1", {
    teamId: document.teamId,
    streamId: document.companyId,
    aggregateType: "peppol.document",
    aggregateId: document.id,
    idempotencyKey: `peppol.document.sent:${document.id}`,
    payload: {
      companyId: document.companyId,
      docType: document.type,
      senderId: document.senderId,
      receiverId: document.receiverId,
      peppolMessageId: document.peppolMessageId,
      peppolConversationId: document.peppolConversationId,
      envelopeId: document.envelopeId,
      countryC1: document.countryC1,
      deliveryStatus,
    },
    data: { direction: "outgoing", ...snapshot },
    tx,
  });
}

export async function loadOutgoingPayload(documentId: string) {
  const [document] = await db.select({
    xml: transmittedDocuments.xml,
    xmlLocation: transmittedDocuments.xmlLocation,
    parsed: transmittedDocuments.parsed,
    attachmentsLocation: transmittedDocuments.attachmentsLocation,
    s3KeyPrefix: transmittedDocuments.s3KeyPrefix,
  }).from(transmittedDocuments).where(eq(transmittedDocuments.id, documentId)).limit(1);
  if (!document) return { xml: null, parsed: null };
  const [xml, parsed] = await Promise.all([
    resolveDocumentXml(document),
    resolveDocumentParsedWithAttachments(document),
  ]);
  return { xml, parsed: parsed ?? null };
}

export async function notifyRecoveredSend(document: SentDocument, isPlayground: boolean) {
  try {
    const [company] = await db.select({ name: companies.name }).from(companies)
      .where(eq(companies.id, document.companyId));
    if (!company) return;
    const payload = await loadOutgoingPayload(document.id);
    const { sendOutgoingDocumentNotifications } = await import("@peppol/data/send-document-notifications");
    await sendOutgoingDocumentNotifications({
      transmittedDocumentId: document.id,
      companyId: document.companyId,
      companyName: company.name,
      type: document.type,
      parsedDocument: payload.parsed,
      xmlDocument: payload.xml,
      counterpartyAddress: document.receiverId,
      isPlayground,
    });
  } catch (error) {
    console.error("Failed to notify after confirming a document handover:", error);
    sendSystemAlert("Document Notification Sending Failed",
      `Failed to send outgoing document notification for document ${document.id}.`, "error");
  }
}
