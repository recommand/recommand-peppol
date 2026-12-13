import { sanitizeAttachmentFilename } from "@peppol/utils/attachment-filenames";
import { ensureFileExtension } from "@peppol/utils/document-filename";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import { SendingFailure } from "@peppol/utils/pipelines/sending/errors";
import type { AnyDocumentType } from "@peppol/utils/type-repository/document-types/types";

type RepositoryPdfOptions = {
  customPdfFilename?: string;
  pdfa?: boolean;
};

export async function generateAndAttachRepositoryPdf(
  documentId: string,
  documentType: AnyDocumentType,
  documentToRender: any,
  documentToAttachTo: any,
  options: RepositoryPdfOptions = {},
): Promise<any> {
  if (!documentType.pdfGeneration) {
    throw new Error(`PDF generation is not supported for ${documentType.key}.`);
  }

  const filename = ensureFileExtension(options.customPdfFilename || documentType.generateFilename(documentToRender), "pdf");
  const pdf = await documentType.render(documentToRender, { format: "pdf", pdfa: options.pdfa }, { documentId });
  const attachment = pdfAttachment(filename, Buffer.from(pdf));
  return documentType.pdfGeneration.attachGeneratedPdf(documentToAttachTo, attachment);
}

export function pdfFilename(name: string) {
  return ensureFileExtension(sanitizeAttachmentFilename(name) || "document", "pdf");
}

export async function renderPdfBytes(
  documentId: string,
  type: AnyDocumentType,
  document: unknown,
  pdfa = false,
) {
  try {
    const bytes = await type.render(document, pdfa ? { format: "pdf", pdfa } : { format: "pdf" }, { documentId });
    return Buffer.from(bytes);
  } catch {
    throw new SendingFailure("PDF rendering unavailable. Try again later.", 503);
  }
}

export function pdfAttachment(filename: string, pdf: Buffer): Attachment {
  return {
    id: filename,
    filename,
    mimeCode: "application/pdf",
    description: null,
    embeddedDocument: pdf.toString("base64"),
    url: null,
  };
}

export function findFirstEmbeddedPdfAttachment(
  attachments: Attachment[] | null | undefined
): Attachment | null {
  if (!Array.isArray(attachments)) {
    return null;
  }
  return (
    attachments.find(
      (attachment) =>
        attachment.embeddedDocument &&
        (attachment.mimeCode === "application/pdf" ||
          attachment.filename.toLowerCase().endsWith(".pdf"))
    ) ?? null
  );
}
