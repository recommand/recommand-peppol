import { publishEvent } from "@core/data/rules/events";
import { getCompanyByPeppolId } from "@peppol/data/companies";
import { assignSupplierLabelsToDocument } from "@peppol/data/document-labels";
import {
  parsedHasAttachments,
  uploadDocumentOriginalPayload,
  type OriginalPayloadContainerFormat,
} from "@peppol/data/offload/storage";
import { DOCUMENT_SCHEME, PROCESS_SCHEME } from "@peppol/data/phoss-smp/service-metadata";
import { sendIncomingDocumentNotifications } from "@peppol/data/send-document-notifications";
import { findSupplierByVatAndPeppolId } from "@peppol/data/suppliers";
import { validateXmlDocument } from "@peppol/data/validation/client";
import { getValidationProfile } from "@peppol/utils/type-repository/peppol";
import { transmittedDocuments } from "@peppol/db/schema";
import { recordUsageEvents, usageEventId } from "@peppol/data/usage";
import { isBillableDocument } from "@peppol/utils/type-repository/document-types/billing";
import type { CreditNote } from "@peppol/utils/parsing/creditnote/schemas";
import type { Invoice } from "@peppol/utils/parsing/invoice/schemas";
import { sendSystemAlert } from "@peppol/utils/system-notifications/telegram";
import { UserFacingError } from "@peppol/utils/util";
import { checkPeppolEntitlementForTeamId, PEPPOL_ENTITLEMENTS } from "@peppol/lib/entitlements";
import { db } from "@recommand/db";
import { ulid } from "ulid";
import { prepareIncomingDocument } from "./prepare-document";
import type { ReceivingPipelineInput, ReceivingPipelineResult } from "./types";

export async function receivingPipeline(
  options: ReceivingPipelineInput,
): Promise<ReceivingPipelineResult> {
  const announce = options.announce ?? true;
  const senderId = options.senderId.startsWith("iso6523-actorid-upis::")
    ? options.senderId.split("::")[1]
    : options.senderId;
  const receiverId = options.receiverId.startsWith("iso6523-actorid-upis::")
    ? options.receiverId.split("::")[1]
    : options.receiverId;

  const company = await getCompanyByPeppolId({
    peppolId: receiverId,
    playgroundTeamId: options.playgroundTeamId,
    useTestNetwork: options.useTestNetwork,
  });
  if (!company) {
    throw new UserFacingError("Company not found");
  }

  const documentSchemePrefix = `${DOCUMENT_SCHEME}::`;
  const docTypeId = options.docTypeId.startsWith(documentSchemePrefix)
    ? options.docTypeId.substring(documentSchemePrefix.length)
    : options.docTypeId;
  const processSchemePrefix = `${PROCESS_SCHEME}::`;
  const processId = options.processId.startsWith(processSchemePrefix)
    ? options.processId.substring(processSchemePrefix.length)
    : options.processId;

  // A team without access to its documents still receives them, so nothing sent to
  // it is lost, but no event announces them, then or later.
  const documentAccess = await checkPeppolEntitlementForTeamId(company.teamId, PEPPOL_ENTITLEMENTS.DOCUMENT_ACCESS);

  const received = await prepareIncomingDocument({
    docTypeId,
    processId,
    body: options.body,
    contentType: options.contentType,
    company,
    senderId,
  });
  const validation = await validateXmlDocument(received.xmlDocument, {
    profile: getValidationProfile(docTypeId),
  });
  const type = received.type;
  const parsedDocument = received.parsedDocument;
  const transmittedDocumentId = `doc_${ulid()}`;
  const transmittedDocumentCreatedAt = new Date();
  const counterparties = received.documentType && parsedDocument
    ? received.documentType.extractCounterparties(parsedDocument)
    : { senderName: null, receiverName: null };
  const documentNumber = received.documentType && parsedDocument
    ? received.documentType.extractDocumentNumber(parsedDocument)
    : null;
  const documentSearchableText = received.documentType && parsedDocument
    ? received.documentType.extractSearchableText(parsedDocument)
    : "";
  const searchText = [
    transmittedDocumentId,
    senderId,
    receiverId,
    docTypeId,
    processId,
    options.countryC1,
    documentSearchableText,
  ]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ");
  let s3KeyPrefix: string | null = null;
  let originalPayloadLocation: "none" | "s3" = "none";
  let originalPayloadContainerFormat: OriginalPayloadContainerFormat = "none";

  if (received.originalPayload) {
    try {
      s3KeyPrefix = await uploadDocumentOriginalPayload(
        {
          id: transmittedDocumentId,
          teamId: company.teamId,
          companyId: company.id,
          createdAt: transmittedDocumentCreatedAt,
        },
        received.originalPayload.content,
        received.originalPayload.containerFormat,
      );
      originalPayloadLocation = "s3";
      originalPayloadContainerFormat = received.originalPayload.containerFormat;
    } catch (error) {
      console.error("Failed to upload original incoming payload:", error);
      sendSystemAlert(
        "Original Payload Upload Failed",
        `Failed to upload original incoming payload. Error: \`\`\`\n${error}\n\`\`\``,
        "error",
      );
    }
  }

  // The document, its event and its usage are recorded together. A receipt that
  // fails halfway leaves nothing behind, so the provider's retry processes it from
  // the start instead of finding a document whose event or usage never followed.
  const publishedEventTypes: string[] = [];
  const transmittedDocument = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(transmittedDocuments)
      .values({
        id: transmittedDocumentId,
        teamId: company.teamId,
        companyId: company.id,
        createdAt: transmittedDocumentCreatedAt,
        direction: "incoming",
        senderId,
        receiverId,
        docTypeId,
        processId,
        countryC1: options.countryC1,
        accessPointProvider: company.accessPointProvider,
        smpProvider: company.smpProvider,
        xml: received.xmlDocument,
        xmlLocation: "db",
        attachmentsLocation: parsedHasAttachments(parsedDocument) ? "db" : "none",
        originalPayloadLocation,
        originalPayloadContainerFormat,
        s3KeyPrefix,
        peppolMessageId: options.as4MessageId ?? null,
        peppolConversationId: options.as4ConversationId ?? null,
        envelopeId: options.sbdhInstanceIdentifier ?? null,
        apTransactionId: options.apTransactionId ?? null,
        type,
        parsed: parsedDocument,
        validation,
        ...counterparties,
        documentNumber,
        searchText,
      })
      .returning({ id: transmittedDocuments.id })
      .then((rows) => rows[0]);

    if (documentAccess.allowed && announce) {
      await publishEvent("peppol.document.received.v1", {
        teamId: company.teamId,
        aggregateType: "peppol.document",
        aggregateId: inserted.id,
        idempotencyKey: `peppol.document.received:${inserted.id}`,
        tx,
        payload: {
          companyId: company.id,
          docType: type,
          senderId,
          receiverId,
          peppolMessageId: options.as4MessageId ?? null,
          peppolConversationId: options.as4ConversationId ?? null,
          envelopeId: options.sbdhInstanceIdentifier ?? null,
          countryC1: options.countryC1,
        },
      });
      publishedEventTypes.push("peppol.document.received.v1");
    }

    // Transport receipts and platform-level lifecycle statuses are not charged; see
    // isBillableDocument for the rule. The detected type decides, so a lifecycle
    // status we could not read is not charged as an unknown business document.
    if (!options.skipBilling && isBillableDocument(received.probableType, parsedDocument)) {
      await recordUsageEvents([
        {
          id: usageEventId({
            transmittedDocumentId: inserted.id,
            direction: "incoming",
            channel: "peppol",
          }),
          teamId: company.teamId,
          companyId: company.id,
          direction: "incoming",
          transmittedDocumentId: inserted.id,
        },
      ], tx);
    }

    return inserted;
  });

  if (parsedDocument && (type === "invoice" || type === "creditNote")) {
    try {
      const vatNumber =
        (parsedDocument as Invoice | CreditNote).seller?.vatNumber || null;
      const supplier = await findSupplierByVatAndPeppolId(
        company.teamId,
        vatNumber,
        senderId,
      );

      if (supplier) {
        await assignSupplierLabelsToDocument(
          company.teamId,
          transmittedDocument.id,
          supplier.id,
        );
      }
    } catch (error) {
      console.error("Failed to match supplier or assign labels:", error);
    }
  }

  if (announce) {
    try {
      await sendIncomingDocumentNotifications({
        transmittedDocumentId: transmittedDocument.id,
        companyId: company.id,
        companyName: company.name,
        type,
        parsedDocument,
        xmlDocument: received.xmlDocument,
        counterpartyAddress: senderId,
        isPlayground:
          options.useTestNetwork || options.playgroundTeamId ? true : false,
      });
    } catch (error) {
      console.error("Failed to send incoming document notifications:", error);
      sendSystemAlert(
        "Document Notification Sending Failed",
        `Failed to send incoming document notification for document ${transmittedDocument.id}.`,
        "error",
      );
    }
  }

  return { transmittedDocumentId: transmittedDocument.id, publishedEventTypes };
}

export type {
  IncomingOriginalPayload,
  PreparedIncomingDocument,
  ReceivingPipelineInput,
  ReceivingPipelineResult,
} from "./types";
