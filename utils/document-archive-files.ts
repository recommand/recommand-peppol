import type JSZip from "jszip";
import type { PublicTransmittedDocument } from "@peppol/data/transmitted-documents";
import { createAttachmentFilenameAllocator } from "@peppol/utils/attachment-filenames";
import type { DocumentLanguage } from "@peppol/utils/document-language";
import { generatedPdfAttachment } from "@peppol/utils/generated-pdf";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import { renderDocumentPdf } from "@peppol/utils/stored-document-renderer";

export type PdfGenerationMode = "always" | "never" | "when_no_pdf_attachment";

const AUTO_GENERATED_PDF = "auto-generated.pdf";

/**
 * Adds a document's attachments to a zip, each under a safe name that isn't one of `reservedNames`, and an
 * `auto-generated.pdf` as `generatePdf` asks. That file is the PDF generated when the document was sent, if
 * there is one, and it's then left out of the attachments, so the zip holds it once.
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
  const generated = generatePdf === "always" ? generatedPdfAttachment(document, attachments, language) : null;
  const attachmentFilename = createAttachmentFilenameAllocator([...reservedNames, AUTO_GENERATED_PDF]);
  let hasPdfAttachment = false;

  attachments.forEach((attachment, index) => {
    const { embeddedDocument, mimeCode } = attachment;
    if (!embeddedDocument || !mimeCode) return;

    const name = index === generated?.index ? AUTO_GENERATED_PDF : attachmentFilename(attachment);
    zip.file(name, Buffer.from(embeddedDocument, "base64"));
    hasPdfAttachment ||= mimeCode === "application/pdf";
  });

  if (generated || generatePdf === "never" || (generatePdf === "when_no_pdf_attachment" && hasPdfAttachment)) {
    return;
  }

  try {
    zip.file(AUTO_GENERATED_PDF, await renderDocumentPdf(document, { language }));
  } catch (error) {
    // The rest of the zip is still of use without it
    console.error(`Failed to generate a PDF for document ${document.id}:`, error);
  }
}
