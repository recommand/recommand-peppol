import JSZip from "jszip";
import { renderDocumentPdf } from "@peppol/utils/stored-document-renderer";
import type { DocumentLanguage } from "@peppol/utils/document-language";
import type { PublicTransmittedDocumentWithLabels } from "@peppol/data/transmitted-documents";
import {
  hydrateDocumentParsedAttachments,
  originalPayloadFilename,
  resolveDocumentOriginalPayload,
  resolveDocumentXml,
  resolveDocumentXmlAndAttachments,
} from "@peppol/data/offload/storage";
import { addDocumentAttachments, type PdfGenerationMode } from "@peppol/utils/document-archive-files";
import { S3_REQUEST_CONCURRENCY, mapWithConcurrency } from "@peppol/utils/concurrency";

export async function buildDocumentsArchive(
  documents: PublicTransmittedDocumentWithLabels[],
  options: {
    outputType: "flat" | "nested";
    generatePdf: PdfGenerationMode;
    language?: DocumentLanguage;
  }
) {
  const zip = new JSZip();

  if (options.outputType === "flat") {
    await mapWithConcurrency(documents, S3_REQUEST_CONCURRENCY, async (document) => {
      const xml = await resolveDocumentXml(document);
      if (xml) {
        zip.file(`${document.id}.xml`, xml);
      } else {
        const pdfBuffer = await renderDocumentPdf(document, { language: options.language });
        zip.file(`${document.id}.pdf`, pdfBuffer);
      }
    });

    return zip.generateAsync({ type: "nodebuffer" });
  }

  await mapWithConcurrency(documents, S3_REQUEST_CONCURRENCY, async (document) => {
    const folder = zip.folder(document.id);

    if (!folder) {
      return;
    }

    const [{ xml, attachments }, originalPayload] = await Promise.all([
      resolveDocumentXmlAndAttachments(document),
      resolveDocumentOriginalPayload(document),
    ]);

    const parsed = hydrateDocumentParsedAttachments(document.parsed, attachments);
    const {
      xml: _xml,
      xmlLocation,
      attachmentsLocation,
      originalPayloadLocation,
      originalPayloadContainerFormat,
      s3KeyPrefix,
      ...documentMetadata
    } = { ...document, parsed };
    folder.file("document.json", JSON.stringify(documentMetadata, null, 2));

    if (xml) {
      folder.file("document.xml", xml);
    }

    if (originalPayload) {
      folder.file(
        originalPayloadFilename(document.originalPayloadContainerFormat),
        originalPayload
      );
    }

    await addDocumentAttachments(folder, document, attachments, {
      generatePdf: options.generatePdf,
      language: options.language,
      reservedNames: [
        "document.json",
        "document.xml",
        originalPayloadFilename(document.originalPayloadContainerFormat),
      ],
    });
  });

  return zip.generateAsync({ type: "nodebuffer" });
}
