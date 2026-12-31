import { sanitizeAttachmentFilename } from "@peppol/utils/attachment-filenames";
import { ensureFileExtension } from "@peppol/utils/document-filename";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import { SendingFailure } from "@peppol/utils/pipelines/sending/errors";
import { InvalidTemplateError } from "@peppol/utils/tailwind-pdf";
import type { AnyDocumentType, RenderContext } from "@peppol/utils/type-repository/document-types/types";

type RepositoryPdfOptions = {
  customPdfFilename?: string;
  template?: string;
};

export async function generateAndAttachRepositoryPdf(
  context: RenderContext,
  documentType: AnyDocumentType,
  documentToRender: any,
  documentToAttachTo: any,
  options: RepositoryPdfOptions = {},
): Promise<{ document: any; pdf: Buffer }> {
  if (!documentType.pdfGeneration) {
    throw new Error(`PDF generation is not supported for ${documentType.key}.`);
  }

  const filename = ensureFileExtension(options.customPdfFilename || documentType.generateFilename(documentToRender), "pdf");
  const pdf = await renderPdfBytes(context, documentType, documentToRender, options.template);
  const attachment = pdfAttachment(filename, pdf);
  return { document: documentType.pdfGeneration.attachGeneratedPdf(documentToAttachTo, attachment), pdf };
}

export function pdfFilename(name: string) {
  return ensureFileExtension(sanitizeAttachmentFilename(name) || "document", "pdf");
}

export async function renderPdfBytes(
  context: RenderContext,
  type: AnyDocumentType,
  document: unknown,
  template?: string,
) {
  try {
    const bytes = await type.render(document, { format: "pdf", template }, context);
    return Buffer.from(bytes);
  } catch (error) {
    if (template !== undefined && error instanceof InvalidTemplateError) {
      throw new SendingFailure({ "pdfGeneration.template": error.problems }, 400);
    }
    console.error("Failed to render a PDF:", error);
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
