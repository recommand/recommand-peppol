import type { Attachment } from "postmark";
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

/**
 * The name of the document's XML in an email. The base comes from the
 * document number, which the sender chooses.
 */
export function documentXmlAttachmentFilename(base: string): string {
  return `${sanitizeAttachmentFilename(base) ?? "document"}.xml`;
}
