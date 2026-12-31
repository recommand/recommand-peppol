import JSZip from "jszip";
import { eq } from "drizzle-orm";
import { db } from "@recommand/db";
import { transmittedDocuments } from "@peppol/db/schema";
import { resolveDocumentXmlAndAttachments } from "@peppol/data/offload/storage";
import { addDocumentAttachments, type PdfGenerationMode } from "@peppol/utils/document-archive-files";

/**
 * A zip with a document's XML, its attachments and, if asked, a rendered PDF.
 * Looks the document up by id alone: the caller decides who may download it.
 * Null when there is no such document.
 */
export async function buildDocumentFilesArchive(
  documentId: string,
  generatePdf: PdfGenerationMode
): Promise<Buffer | null> {
  const [document] = await db
    .select()
    .from(transmittedDocuments)
    .where(eq(transmittedDocuments.id, documentId))
    .limit(1);

  if (!document) {
    return null;
  }

  const zip = new JSZip();

  const { xml, attachments } = await resolveDocumentXmlAndAttachments(document);
  if (xml) {
    zip.file("document.xml", xml);
  }

  await addDocumentAttachments(zip, document, attachments, {
    generatePdf,
    reservedNames: ["document.xml"],
  });

  return await zip.generateAsync({ type: "nodebuffer" });
}
