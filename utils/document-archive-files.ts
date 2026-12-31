import type JSZip from "jszip";
import type { PublicTransmittedDocument } from "@peppol/data/transmitted-documents";
import { createAttachmentFilenameAllocator } from "@peppol/utils/attachment-filenames";
import type { DocumentLanguage } from "@peppol/utils/document-language";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import { renderDocumentPdf } from "@peppol/utils/stored-document-renderer";

export type PdfGenerationMode = "always" | "never" | "when_no_pdf_attachment";

const AUTO_GENERATED_PDF = "auto-generated.pdf";

/**
 * Adds a document's attachments to a zip, each under a safe name that isn't one of `reservedNames`, and an
 * `auto-generated.pdf` as `generatePdf` asks.
 */
export async function addDocumentAttachments(
  zip: JSZip,
  document: PublicTransmittedDocument,
  attachments: Attachment[],
  { generatePdf, language, reservedNames }: {
    generatePdf: PdfGenerationMode;
    language?: DocumentLanguage;
    reservedNames: string[];
  },
): Promise<void> {
  const attachmentFilename = createAttachmentFilenameAllocator([...reservedNames, AUTO_GENERATED_PDF]);
  let hasPdfAttachment = false;

  attachments.forEach((attachment) => {
    const { embeddedDocument, mimeCode } = attachment;
    if (!embeddedDocument || !mimeCode) return;

    zip.file(attachmentFilename(attachment), Buffer.from(embeddedDocument, "base64"));
    hasPdfAttachment ||= mimeCode === "application/pdf";
  });

  if (generatePdf === "never" || (generatePdf === "when_no_pdf_attachment" && hasPdfAttachment)) {
    return;
  }

  try {
    zip.file(AUTO_GENERATED_PDF, await renderDocumentPdf(document, { language }));
  } catch (error) {
    // The rest of the zip is still of use without it
    console.error(`Failed to generate a PDF for document ${document.id}:`, error);
  }
}
