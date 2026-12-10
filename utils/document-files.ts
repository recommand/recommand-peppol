import JSZip from "jszip";
import {
  hydrateDocumentParsedAttachments,
  originalPayloadFilename,
  resolveDocumentAttachments,
  resolveDocumentOriginalPayload,
  resolveDocumentParsedWithAttachments,
  resolveDocumentXml,
  resolveDocumentXmlAndAttachments,
} from "@peppol/data/offload/storage";
import type { PublicTransmittedDocumentWithLabels } from "@peppol/data/transmitted-documents";
import { createAttachmentFilenameAllocator } from "@peppol/utils/attachment-filenames";
import { renderDocumentPdf } from "@peppol/utils/document-renderer";

export type PdfGenerationMode = "always" | "never" | "when_no_pdf_attachment";

/** A document's metadata and parsed contents, with its attachments, as `document.json` holds them: without the XML or where its payloads are stored. */
const documentMetadata = (document: PublicTransmittedDocumentWithLabels, parsed: unknown) => {
  const {
    attachmentsLocation: _attachmentsLocation,
    originalPayloadContainerFormat: _originalPayloadContainerFormat,
    originalPayloadLocation: _originalPayloadLocation,
    s3KeyPrefix: _s3KeyPrefix,
    xml: _xml,
    xmlLocation: _xmlLocation,
    ...metadata
  } = { ...document, parsed };

  return metadata;
};

/**
 * Everything stored for a document as a zip: `document.json`, `document.xml` as it went over the network,
 * the original payload when there is one, each binary attachment, and a rendered `auto-generated.pdf` as
 * `generatePdf` asks.
 */
export async function buildDocumentPackage(
  document: PublicTransmittedDocumentWithLabels,
  { generatePdf }: { generatePdf: PdfGenerationMode }
): Promise<Uint8Array<ArrayBuffer>> {
  const zip = new JSZip();

  const [{ xml, attachments }, originalPayload] = await Promise.all([
    resolveDocumentXmlAndAttachments(document),
    resolveDocumentOriginalPayload(document),
  ]);

  zip.file("document.json", JSON.stringify(documentMetadata(document, hydrateDocumentParsedAttachments(document.parsed, attachments)), null, 2));

  if (xml) {
    zip.file("document.xml", xml);
  }

  if (originalPayload) {
    zip.file(originalPayloadFilename(document.originalPayloadContainerFormat), originalPayload);
  }

  let hasPdfAttachment = false;
  if (attachments) {
    const attachmentFilename = createAttachmentFilenameAllocator([
      "document.json",
      "document.xml",
      originalPayloadFilename(document.originalPayloadContainerFormat),
      "auto-generated.pdf",
    ]);
    for (const attachment of attachments) {
      const base64 = attachment.embeddedDocument;
      const mimeCode = attachment.mimeCode;

      if (base64 && mimeCode) {
        zip.file(attachmentFilename(attachment), Buffer.from(base64, "base64"));
        if (mimeCode === "application/pdf") {
          hasPdfAttachment = true;
        }
      }
    }
  }

  if (generatePdf === "always" || (generatePdf === "when_no_pdf_attachment" && !hasPdfAttachment)) {
    try {
      zip.file("auto-generated.pdf", await renderDocumentPdf(document));
    } catch (error) {
      // The rest of the package is still of use without it
      console.error("Failed to generate PDF for document package:", error);
    }
  }

  return new Uint8Array(await zip.generateAsync({ type: "nodebuffer" }));
}

/** The first attachment that is a PDF with contents, as the sender attached it: usually the invoice as they issued it. */
export async function attachedPdf(document: PublicTransmittedDocumentWithLabels): Promise<Uint8Array<ArrayBuffer> | null> {
  const attachment = (await resolveDocumentAttachments(document)).find(
    ({ embeddedDocument, mimeCode }) => embeddedDocument && mimeCode?.toLowerCase() === "application/pdf"
  );

  return attachment ? new Uint8Array(Buffer.from(attachment.embeddedDocument!, "base64")) : null;
}

export const documentFileFormats = ["pdf", "xml", "json", "package"] as const;

export type DocumentFileFormat = (typeof documentFileFormats)[number];

export type DocumentFile = {
  body: string | Uint8Array<ArrayBuffer>;
  contentType: string;
  filename: string;
};

/**
 * One of the files the app offers for a document: `document.json`, the XML as it went over the network,
 * a PDF, or the package of everything stored for it. The PDF is the first one attached to the document,
 * or a rendering of it when none is. Null for a document without XML; a document without an attached PDF
 * that can't be rendered fails as the renderer does.
 */
export async function documentFile(document: PublicTransmittedDocumentWithLabels, format: DocumentFileFormat): Promise<DocumentFile | null> {
  switch (format) {
    case "json": {
      const parsed = await resolveDocumentParsedWithAttachments(document);

      return {
        body: JSON.stringify(documentMetadata(document, parsed), null, 2),
        contentType: "application/json; charset=utf-8",
        filename: `${document.id}.json`,
      };
    }
    case "xml": {
      const xml = await resolveDocumentXml(document);

      return xml ? { body: xml, contentType: "application/xml; charset=utf-8", filename: `${document.id}.xml` } : null;
    }
    case "pdf":
      return {
        body: (await attachedPdf(document)) ?? new Uint8Array(await renderDocumentPdf(document)),
        contentType: "application/pdf",
        filename: `${document.id}.pdf`,
      };
    case "package":
      // A rendered PDF always, as the app's download does
      return {
        body: await buildDocumentPackage(document, { generatePdf: "always" }),
        contentType: "application/zip",
        filename: `${document.id}.zip`,
      };
  }
}
