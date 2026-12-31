import type { Attachment } from "postmark";
import type { Attachment as DocumentAttachment } from "@peppol/utils/parsing/invoice/schemas";
import {
  createAttachmentFilenameAllocator,
  sanitizeAttachmentFilename,
} from "@peppol/utils/attachment-filenames";

/**
 * The document's embedded attachments as email attachments, each under a safe
 * file name that differs from the others and from `reservedNames`, the other
 * files the email carries.
 */
export function extractDocumentAttachments(
  parsedDocument: unknown,
  reservedNames: Iterable<string> = [],
): Attachment[] {
  if (
    !parsedDocument ||
    typeof parsedDocument !== "object" ||
    !("attachments" in parsedDocument) ||
    !Array.isArray(parsedDocument.attachments)
  ) {
    return [];
  }

  const attachmentFilename = createAttachmentFilenameAllocator(reservedNames);

  return parsedDocument.attachments.flatMap((attachment) =>
    attachment?.embeddedDocument
      ? [{
          Content: attachment.embeddedDocument,
          ContentID: null,
          ContentType: attachment.mimeCode,
          Name: attachmentFilename(attachment),
        }]
      : [],
  );
}

/** `attachments` without the one that is the same file as `other`, for an email that carries both. */
export function withoutCopyOf(attachments: Attachment[], other: Pick<Attachment, "Content"> | null): Attachment[] {
  return other ? attachments.filter(({ Content }) => Content !== other.Content) : attachments;
}

/**
 * The name of the document's XML in an email. The base comes from the
 * document number, which the sender chooses.
 */
export function documentXmlAttachmentFilename(base: string): string {
  return `${sanitizeAttachmentFilename(base) ?? "document"}.xml`;
}

export function buildDocumentEmailAttachments(
  filename: string,
  options: {
    parsedDocument: unknown;
    xmlDocument: string | null;
    attachmentOverride?: DocumentAttachment[];
  },
): Attachment[] {
  if (options.attachmentOverride) {
    return extractDocumentAttachments({ attachments: options.attachmentOverride });
  }
  if (!options.xmlDocument) return extractDocumentAttachments(options.parsedDocument);
  const name = documentXmlAttachmentFilename(filename);
  const attachments = extractDocumentAttachments(options.parsedDocument, [name]);
  attachments.push({
    Content: Buffer.from(options.xmlDocument, "utf-8").toString("base64"),
    ContentID: null,
    ContentType: "application/xml",
    Name: name,
  });
  return attachments;
}
