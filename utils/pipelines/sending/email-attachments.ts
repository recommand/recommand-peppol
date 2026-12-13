import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import type { OutputFormat } from "@peppol/utils/parsing/send-document";
import { findFirstEmbeddedPdfAttachment, pdfAttachment, pdfFilename, renderPdfBytes } from "@peppol/utils/pdf-attachment-helper";
import { SendingFailure } from "@peppol/utils/pipelines/sending/errors";
import { buildZugferd } from "@peppol/utils/pipelines/sending/zugferd";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";

export type EmailAttachmentOptions = {
  format?: OutputFormat;
  filename?: string;
};

export type EmailSource = {
  documentId: string;
  type: string;
  parsed: unknown;
  senderAddress: string;
  recipientAddress: string | null;
  emailAddress?: string;
};

export async function prepareEmailAttachments(source: EmailSource, options: EmailAttachmentOptions) {
  const { format, filename } = options;
  if (!format || format === "auto" || format === "xml") return {};

  const type = getDocumentType(source.type);
  if (!type?.pdfGeneration || !source.parsed) {
    throw new SendingFailure("Missing billing document for PDF email.", 400);
  }
  const parsed = type.documentSchema.parse(source.parsed);
  if (format === "zugferd") {
    const hybrid = await buildZugferd({ ...source, parsed, filename });
    return {
      hybrid,
      attachmentOverride: [pdfAttachment(hybrid.filename, hybrid.pdf), ...hybrid.attachments],
    };
  }
  const attachments: Attachment[] = parsed.attachments ?? [];
  if (findFirstEmbeddedPdfAttachment(attachments)) return { attachmentOverride: attachments };
  const bytes = await renderPdfBytes(source.documentId, type, parsed);
  const name = pdfFilename(filename || type.generateFilename(parsed));
  return { attachmentOverride: [pdfAttachment(name, bytes), ...attachments] };
}
