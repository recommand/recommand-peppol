import { checkPeppolEntitlementForTeamId, PEPPOL_ENTITLEMENTS } from "@peppol/lib/entitlements";
import type { DocumentIncomingNotificationProps } from "@peppol/emails/document-incoming-notification";
import type { DocumentOutgoingNotificationProps } from "@peppol/emails/document-outgoing-notification";
import { getCompanyById } from "@peppol/data/companies";
import { getTeamExtensionAndCompanyByCompanyId } from "@peppol/data/teams";
import { getPeppolUse } from "@peppol/utils/playground";
import { getCompanyIdentifiers } from "@peppol/data/company-identifiers";
import {
  documentXmlAttachmentFilename,
  extractDocumentAttachments,
  withoutCopyOf,
} from "@peppol/data/email/document-attachments";
import { labels, transmittedDocuments } from "@peppol/db/schema";
import { UNNAMED_PARTY } from "@peppol/utils/type-repository/document-types/constants";
import { resolveDocumentParsedWithAttachments, resolveDocumentXml } from "@peppol/data/offload/storage";
import { sendSystemAlert } from "@peppol/utils/system-notifications/telegram";
import { documentRenderContext } from "@peppol/utils/document-render-context";
import { resolveStoredRendering } from "@peppol/data/document-language";
import { generatedPdfAttachment } from "@peppol/utils/generated-pdf";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import type {
  AnyDocumentType,
  ParsedDocumentOf,
  StoredDocumentType,
} from "@peppol/utils/type-repository/document-types/types";
import { db } from "@recommand/db";
import { and, eq } from "drizzle-orm";
import type { EventEnvelope } from "@core/lib/rules/types";
import { appDocumentUrl, appUrl } from "@peppol/utils/app-urls";

type RepositoryDocument = ParsedDocumentOf<AnyDocumentType>;

function getDocumentDetails(type: string, parsedDocument: RepositoryDocument | null) {
  const documentType = getDocumentType(type);
  return documentType?.email && parsedDocument
    ? documentType.email.extractDocumentDetails(parsedDocument)
    : {};
}

export async function buildIncomingDocumentNotificationProps(
  event: EventEnvelope
): Promise<DocumentIncomingNotificationProps> {
  const [document] = await db
    .select({
      id: transmittedDocuments.id,
      companyId: transmittedDocuments.companyId,
      type: transmittedDocuments.type,
      parsed: transmittedDocuments.parsed,
      senderId: transmittedDocuments.senderId,
      receiverId: transmittedDocuments.receiverId,
    })
    .from(transmittedDocuments)
    .where(eq(transmittedDocuments.id, event.aggregateId))
    .limit(1);

  if (!document) {
    throw new Error(`Document not found for event ${event.aggregateId}`);
  }

  const company = await getCompanyById(document.companyId);
  if (!company) {
    throw new Error(`Company not found for document ${document.id}`);
  }

  const { documentNumber, amount, amountDue, currency, senderName } =
    getDocumentDetails(
      document.type,
      (document.parsed as RepositoryDocument | null | undefined) ?? null,
    );

  return {
    event,
    companyName: company.name,
    senderName: senderName ?? UNNAMED_PARTY,
    documentType: getDocumentType(document.type)?.translatableTitle ?? "Document",
    documentNumber,
    amount,
    amountDue,
    currency,
    documentUrl: appDocumentUrl(document.id),
    senderAddress: document.senderId,
    // These props are built for an email a rule sends, not the company's notification settings.
    cause: "rule",
    rulesUrl: appUrl("/webhooks"),
  };
}

export async function buildOutgoingDocumentNotificationProps(
  event: EventEnvelope
): Promise<DocumentOutgoingNotificationProps> {
  const [document] = await db
    .select({
      id: transmittedDocuments.id,
      companyId: transmittedDocuments.companyId,
      type: transmittedDocuments.type,
      parsed: transmittedDocuments.parsed,
      senderId: transmittedDocuments.senderId,
      receiverId: transmittedDocuments.receiverId,
    })
    .from(transmittedDocuments)
    .where(eq(transmittedDocuments.id, event.aggregateId))
    .limit(1);

  if (!document) {
    throw new Error(`Document not found for event ${event.aggregateId}`);
  }

  const company = await getCompanyById(document.companyId);
  if (!company) {
    throw new Error(`Company not found for document ${document.id}`);
  }

  const { documentNumber, amount, amountDue, currency, receiverName } =
    getDocumentDetails(
      document.type,
      (document.parsed as RepositoryDocument | null | undefined) ?? null,
    );

  return {
    companyName: company.name,
    recipientName: receiverName ?? UNNAMED_PARTY,
    documentType: getDocumentType(document.type)?.translatableTitle ?? "Document",
    documentNumber,
    amount,
    amountDue,
    currency,
    documentUrl: appDocumentUrl(document.id),
    recipientAddress: document.receiverId,
    cause: "rule",
    rulesUrl: appUrl("/webhooks"),
    channel: getDocumentType(document.type)?.class === "reporting" ? "reporting" : "peppol",
  };
}

export async function buildDocumentLabelNotificationProps(event: EventEnvelope) {
  const payload =
    event.payload && typeof event.payload === "object"
      ? (event.payload as {
          companyId?: string;
          labelId?: string;
          labelExternalId?: string | null;
          docType?: string;
        })
      : undefined;

  const [document] = await db
    .select({
      id: transmittedDocuments.id,
      companyId: transmittedDocuments.companyId,
      type: transmittedDocuments.type,
      parsed: transmittedDocuments.parsed,
      senderId: transmittedDocuments.senderId,
      receiverId: transmittedDocuments.receiverId,
    })
    .from(transmittedDocuments)
    .where(eq(transmittedDocuments.id, event.aggregateId))
    .limit(1);

  const company = payload?.companyId
    ? await getCompanyById(payload.companyId)
    : document?.companyId
      ? await getCompanyById(document.companyId)
      : null;

  const [label] = payload?.labelId
    ? await db
        .select({
          name: labels.name,
          externalId: labels.externalId,
        })
        .from(labels)
        .where(and(eq(labels.id, payload.labelId), eq(labels.teamId, event.teamId)))
        .limit(1)
    : [];

  const documentNumber = document
    ? getDocumentDetails(
        document.type,
        (document.parsed as RepositoryDocument | null | undefined) ?? null,
      ).documentNumber
    : undefined;

  return {
    companyName: company?.name ?? payload?.companyId ?? "Unknown",
    labelName: label?.name ?? payload?.labelExternalId ?? payload?.labelId ?? "Unknown",
    labelExternalId: label?.externalId ?? payload?.labelExternalId ?? null,
    documentType:
      getDocumentType(document?.type ?? payload?.docType ?? "")
        ?.translatableTitle ?? "Document",
    documentNumber,
    documentUrl: appDocumentUrl(event.aggregateId),
  };
}

export async function buildCompanyVerificationNotificationProps(event: EventEnvelope) {
  const payload =
    event.payload && typeof event.payload === "object"
      ? (event.payload as {
          companyId?: string;
        })
      : undefined;

  const found = payload?.companyId
    ? await getTeamExtensionAndCompanyByCompanyId(payload.companyId)
    : null;
  const company = found?.company ?? null;

  const identifiers = company ? await getCompanyIdentifiers(company.id) : [];

  const peppolUse = company
    ? getPeppolUse({
        isSmpRecipient: company.isSmpRecipient,
        isPlayground: found?.teamExtension?.isPlayground,
        useTestNetwork: found?.teamExtension?.useTestNetwork,
      })
    : undefined;

  return {
    peppolUse,
    companyName: company?.name ?? payload?.companyId ?? "Unknown",
    companyUrl: payload?.companyId
      ? appUrl(`/companies/${payload.companyId}`)
      : null,
    peppolIds: identifiers.map((identifier) => `${identifier.scheme}:${identifier.identifier}`),
  };
}

export async function buildIncomingDocumentNotificationAttachmentParts(options: {
  transmittedDocumentId: string;
  companyId: string;
  companyName: string;
  type: StoredDocumentType;
  parsedDocument: RepositoryDocument | null;
  xmlDocument: string | null;
  includeAutoGeneratedPdf: boolean;
  includeDocumentJson: boolean;
}) {
  return buildDocumentNotificationAttachmentParts({
    ...options,
    direction: "incoming",
  });
}

export async function buildOutgoingDocumentNotificationAttachmentParts(options: {
  transmittedDocumentId: string;
  companyId: string;
  companyName: string;
  type: StoredDocumentType;
  parsedDocument: RepositoryDocument | null;
  xmlDocument: string | null;
  includeAutoGeneratedPdf: boolean;
  includeDocumentJson: boolean;
}) {
  return buildDocumentNotificationAttachmentParts({
    ...options,
    direction: "outgoing",
  });
}

async function buildDocumentNotificationAttachmentParts(options: {
  transmittedDocumentId: string;
  companyId: string;
  companyName: string;
  type: StoredDocumentType;
  parsedDocument: RepositoryDocument | null;
  xmlDocument: string | null;
  includeAutoGeneratedPdf: boolean;
  includeDocumentJson: boolean;
  direction: "incoming" | "outgoing";
}) {
  const documentType = getDocumentType(options.type);
  const xmlFilename = documentXmlAttachmentFilename(
    documentType && options.parsedDocument
      ? documentType.generateFilename(options.parsedDocument)
      : "document"
  );
  const embeddedAttachments = extractDocumentAttachments(options.parsedDocument, [
    xmlFilename,
    "auto-generated.pdf",
    "document.json",
  ]);
  const xmlAttachment = options.xmlDocument
    ? {
        Content: Buffer.from(options.xmlDocument, "utf-8").toString("base64"),
        ContentID: null,
        ContentType: "application/xml",
        Name: xmlFilename,
      }
    : null;

  let autoGeneratedPdfAttachment: {
    Content: string;
    ContentID: string | null;
    ContentType: string;
    Name: string;
  } | null = null;

  if (
    options.includeAutoGeneratedPdf &&
    options.parsedDocument &&
    documentType
  ) {
    try {
      const rendering = await resolveStoredRendering(options.transmittedDocumentId);
      const attachments = "attachments" in options.parsedDocument ? options.parsedDocument.attachments : null;
      const generated = generatedPdfAttachment(rendering, attachments ?? []);
      const render = async () =>
        documentType.render(
          options.parsedDocument as never,
          { format: "pdf" },
          await documentRenderContext(options.transmittedDocumentId, rendering.language),
        );
      autoGeneratedPdfAttachment = {
        Content: generated?.attachment.embeddedDocument ?? Buffer.from(await render()).toString("base64"),
        ContentID: null,
        ContentType: "application/pdf",
        Name: "auto-generated.pdf",
      };
    } catch (error) {
      console.error(
        `Failed to generate auto-generated PDF for ${options.direction} notification:`,
        error
      );
      sendSystemAlert(
        "Document Notification Attachment Failed",
        `Failed to generate auto-generated PDF for ${options.direction} document ${options.transmittedDocumentId}.`,
        "error"
      );
    }
  }

  const documentJsonAttachment = options.includeDocumentJson
    ? {
        Content: Buffer.from(
          JSON.stringify(
            {
              id: options.transmittedDocumentId,
              companyId: options.companyId,
              companyName: options.companyName,
              direction: options.direction,
              type: options.type,
              parsed: options.parsedDocument,
            },
            null,
            2
          ),
          "utf-8"
        ).toString("base64"),
        ContentID: null,
        ContentType: "application/json",
        Name: "document.json",
      }
    : null;

  return {
    embeddedAttachments,
    xmlAttachment,
    autoGeneratedPdfAttachment,
    documentJsonAttachment,
  };
}

export async function buildPeppolDocumentEmailAttachments(
  event: EventEnvelope,
  attach: {
    embeddedAttachments?: boolean;
    xmlDocument?: boolean;
    autoGeneratedPdf?: boolean;
    documentJson?: boolean;
  } | undefined
) {
  const attachments: Array<{
    Content: string;
    ContentID: string | null;
    ContentType: string;
    Name: string;
  }> = [];

  if (!attach || event.aggregateType !== "peppol.document") {
    return attachments;
  }

  // A rule's email follows the team's access to its documents: it goes out without them.
  const access = await checkPeppolEntitlementForTeamId(event.teamId, PEPPOL_ENTITLEMENTS.DOCUMENT_ACCESS);
  if (!access.allowed) {
    return attachments;
  }

  const [document] = await db
    .select({
      id: transmittedDocuments.id,
      teamId: transmittedDocuments.teamId,
      createdAt: transmittedDocuments.createdAt,
      xml: transmittedDocuments.xml,
      xmlLocation: transmittedDocuments.xmlLocation,
      parsed: transmittedDocuments.parsed,
      attachmentsLocation: transmittedDocuments.attachmentsLocation,
      s3KeyPrefix: transmittedDocuments.s3KeyPrefix,
      type: transmittedDocuments.type,
      companyId: transmittedDocuments.companyId,
      direction: transmittedDocuments.direction,
    })
    .from(transmittedDocuments)
    .where(eq(transmittedDocuments.id, event.aggregateId))
    .limit(1);

  if (!document) {
    return attachments;
  }

  const company = await getCompanyById(document.companyId);
  if (!company) {
    return attachments;
  }

  const parsedDocument =
    ((await resolveDocumentParsedWithAttachments(document)) as RepositoryDocument | null | undefined) ?? null;
  const xmlDocument = await resolveDocumentXml(document);

  const attachmentParts = document.direction === "outgoing"
    ? await buildOutgoingDocumentNotificationAttachmentParts({
        transmittedDocumentId: document.id,
        companyId: document.companyId,
        companyName: company.name,
        type: document.type,
        parsedDocument,
        xmlDocument,
        includeAutoGeneratedPdf: Boolean(attach.autoGeneratedPdf),
        includeDocumentJson: Boolean(attach.documentJson),
      })
    : await buildIncomingDocumentNotificationAttachmentParts({
        transmittedDocumentId: document.id,
        companyId: document.companyId,
        companyName: company.name,
        type: document.type,
        parsedDocument,
        xmlDocument,
        includeAutoGeneratedPdf: Boolean(attach.autoGeneratedPdf),
        includeDocumentJson: Boolean(attach.documentJson),
      });

  if (attach.embeddedAttachments) {
    attachments.push(
      ...withoutCopyOf(attachmentParts.embeddedAttachments, attach.autoGeneratedPdf ? attachmentParts.autoGeneratedPdfAttachment : null)
    );
  }
  if (attach.xmlDocument && attachmentParts.xmlAttachment) {
    attachments.push(attachmentParts.xmlAttachment);
  }
  if (attach.autoGeneratedPdf && attachmentParts.autoGeneratedPdfAttachment) {
    attachments.push(attachmentParts.autoGeneratedPdfAttachment);
  }
  if (attach.documentJson && attachmentParts.documentJsonAttachment) {
    attachments.push(attachmentParts.documentJsonAttachment);
  }

  return attachments;
}
