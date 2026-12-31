import { resolveDocumentAttachments } from "@peppol/data/offload/storage";
import type { PublicTransmittedDocument } from "@peppol/data/transmitted-documents";
import type { DocumentLanguage } from "@peppol/utils/document-language";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";

type WithGeneratedPdf = Pick<PublicTransmittedDocument, "generatedPdfAttachment" | "language">;

/** The position of a PDF among a document's attachments, or null when it isn't one of them. */
export function attachmentIndexOfPdf(attachments: Attachment[] | null | undefined, pdf: Buffer): number | null {
  const index = (attachments ?? []).findIndex(
    ({ embeddedDocument }) => !!embeddedDocument && Buffer.from(embeddedDocument, "base64").equals(pdf),
  );
  return index === -1 ? null : index;
}

/**
 * The attachment that is the PDF we generated when the document was sent, among `attachments`. It is what
 * the recipient got, so it is handed out wherever a PDF of the document is asked for. Null when none was generated,
 * and when `language` asks for another than the one the PDF is in, which only a new rendering can give.
 */
export function generatedPdfAttachment(
  document: WithGeneratedPdf,
  attachments: Attachment[],
  language?: DocumentLanguage,
): { attachment: Attachment & { embeddedDocument: string }; index: number } | null {
  const index = document.generatedPdfAttachment;
  if (index == null || (language && language !== document.language)) {
    return null;
  }
  const attachment = attachments[index];
  if (!attachment?.embeddedDocument || attachment.mimeCode !== "application/pdf") {
    return null;
  }
  return { attachment: { ...attachment, embeddedDocument: attachment.embeddedDocument }, index };
}

/** The contents of a stored document's generated PDF, under the same conditions as `generatedPdfAttachment`. */
export async function storedGeneratedPdf(
  document: WithGeneratedPdf & Parameters<typeof resolveDocumentAttachments>[0],
  language?: DocumentLanguage,
): Promise<Buffer | null> {
  // Attachments may have to be fetched, so not for a document without one
  if (document.generatedPdfAttachment == null) {
    return null;
  }
  const generated = generatedPdfAttachment(document, await resolveDocumentAttachments(document), language);
  return generated && Buffer.from(generated.attachment.embeddedDocument, "base64");
}
