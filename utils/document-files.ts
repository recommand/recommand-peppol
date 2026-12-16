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
import { createAttachmentFilenameAllocator, extensionForMimeCode, sanitizeAttachmentFilename } from "@peppol/utils/attachment-filenames";
import { renderDocumentPdf } from "@peppol/utils/document-renderer";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";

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
 *
 * When `signal` aborts, for example because the client that asked for the package has gone, the build stops
 * at its next step and rejects with the signal's reason, rather than finishing a zip nobody receives.
 */
export async function buildDocumentPackage(
  document: PublicTransmittedDocumentWithLabels,
  { generatePdf, signal }: { generatePdf: PdfGenerationMode; signal?: AbortSignal }
): Promise<Uint8Array<ArrayBuffer>> {
  signal?.throwIfAborted();
  const zip = new JSZip();

  const [{ xml, attachments }, originalPayload] = await Promise.all([
    resolveDocumentXmlAndAttachments(document, { signal }),
    resolveDocumentOriginalPayload(document, { signal }),
  ]);
  signal?.throwIfAborted();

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

  signal?.throwIfAborted();
  return new Uint8Array(await zip.generateAsync({ type: "nodebuffer" }));
}

/** An attachment with its position among the document's attachments, which is how it's named when chosen. */
export type IndexedAttachment = { attachment: Attachment; index: number };

// What a sender calls the invoice or credit note in an attachment's description or file name, in English,
// Dutch, French and German, such as "Invoice" or "Factuur nr. 1"
const INVOICE_DESCRIPTIONS = new Set([
  "avoir",
  "credit note",
  "creditnota",
  "facture",
  "factuur",
  "gutschrift",
  "invoice",
  "note de crédit",
  "rechnung",
]);

// The words that put a number after them, such as "nr" in "Factuur nr. 1", in the same languages, once
// punctuation such as "#" or the "." of "no." is gone
const NUMBER_MARKERS = new Set(["no", "nr", "num", "number", "nummer", "numéro", "n°", "nº"]);

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The number on its own, not as part of a longer one: `INV-1` isn't in `INV-10`
const numberAlone = (number: string, flags = "u") => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(number)}(?![\\p{L}\\p{N}])`, flags);

const isPdf = ({ embeddedDocument, mimeCode }: Attachment) => !!embeddedDocument && mimeCode?.toLowerCase() === "application/pdf";

// Control characters count as nothing, so a description made only of them is no description
const normalized = (value: string | null | undefined) => (value ?? "").replace(/\p{Cc}/gu, " ").trim().toLowerCase();

const fileStem = (filename: string | null | undefined) => normalized(filename).replace(/\.[^.]*$/, "").trim();

/**
 * How a description or file name calls an attachment the invoice or credit note, once the document number
 * on its own, a file extension and the words marking a number are gone: `exact` when nothing is left or
 * only the word for it, as in "INV-1.pdf", "Factuur nr. INV-1" or "Invoice", and `contains` when the word
 * is among others, as in "Original invoice", but also in an annex's "Bijlage bij factuur INV-1".
 */
const invoiceMatch = (text: string, number: string | null): "contains" | "exact" | null => {
  if (!text) {
    return null;
  }

  const left = (number ? text.replace(numberAlone(number, "gu"), " ") : text)
    .replace(/\.[\p{L}\p{N}]{1,5}$/u, "")
    .replace(/[\s\p{P}]+/gu, " ")
    .trim()
    .split(" ")
    .filter((word) => !!word && !NUMBER_MARKERS.has(word))
    .join(" ");
  if (!left || INVOICE_DESCRIPTIONS.has(left)) {
    return "exact";
  }

  return [...INVOICE_DESCRIPTIONS].some((description) => ` ${left} `.includes(` ${description} `)) ? "contains" : null;
};

const onlyOne = (matches: IndexedAttachment[]) => (matches.length === 1 ? matches[0] : undefined);

/** How the attached PDF was picked: named or described as the invoice, the only PDF attached, or the first of several. */
export type PdfMatch = "first" | "named" | "only";

export type InvoicePdfAttachment = IndexedAttachment & { match: PdfMatch };

/**
 * The attached PDF to serve as the invoice or credit note: the sender's own PDF is the invoice as it was
 * issued, so one is served whenever there is one. In this order: the first PDF whose description or file
 * name calls it the invoice exactly, or whose file name is the document number, or the only one whose
 * reference ID is, since some senders give every attachment the document number as its ID; the only PDF
 * whose description or file name holds the word for it among others, since annexes are described that way
 * too; the only PDF whose file name holds the number on its own, since senders often put the number in the
 * name of every attachment; the only PDF attached; and otherwise the first. A PDF whose description names
 * something else never counts as named through its file name or reference ID. Null only when no PDF is
 * attached, and the PDF is rendered from the document's data instead.
 */
export const invoicePdfAttachment = (
  document: Pick<PublicTransmittedDocumentWithLabels, "parsed" | "type">,
  attachments: Attachment[]
): InvoicePdfAttachment | null => {
  const pdfs = attachments.map((attachment, index) => ({ attachment, index })).filter(({ attachment }) => isPdf(attachment));
  if (pdfs.length === 0) {
    return null;
  }

  const number =
    normalized(document.parsed ? getDocumentType(document.type)?.extractDocumentNumber(document.parsed as never) : null) || null;
  const describedAs = ({ attachment: { description } }: IndexedAttachment) => invoiceMatch(normalized(description), number);
  const filenamedAs = ({ attachment: { filename } }: IndexedAttachment) => invoiceMatch(fileStem(filename), number);
  const candidates = pdfs.filter((pdf) => !normalized(pdf.attachment.description) || !!describedAs(pdf));
  const withNumberAsId = number ? onlyOne(pdfs.filter(({ attachment: { id } }) => normalized(id) === number)) : undefined;
  const exact = pdfs.find(
    (pdf) => describedAs(pdf) === "exact" || (candidates.includes(pdf) && (filenamedAs(pdf) === "exact" || pdf === withNumberAsId))
  );
  const containing = onlyOne(candidates.filter((pdf) => describedAs(pdf) === "contains" || filenamedAs(pdf) === "contains"));
  const holdingNumber = number
    ? onlyOne(candidates.filter(({ attachment: { filename } }) => numberAlone(number).test(fileStem(filename))))
    : undefined;
  const named = exact ?? containing ?? holdingNumber;
  if (named) {
    return { ...named, match: "named" };
  }

  return { ...pdfs[0]!, match: pdfs.length === 1 ? "only" : "first" };
};

/** One of a document's attachments with contents, by its position among them, or `null` when there's none there. */
export const attachmentAt = (attachments: Attachment[], index: number): Attachment | null => {
  const attachment = attachments[index];

  return attachment?.embeddedDocument ? attachment : null;
};

// The types Peppol allows attachments to have; anything else is served as plain bytes, since the sender chose it
const ATTACHMENT_CONTENT_TYPES = new Set([
  "application/pdf",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "image/jpeg",
  "image/png",
  "text/csv",
]);

/**
 * The name and type an attachment is served with: its own, made safe, since its sender chose them. Without a
 * usable name, it's numbered by the same `index` it's listed and chosen by.
 */
export const attachmentFileDetails = ({ filename, mimeCode }: Attachment, index: number) => {
  const contentType = mimeCode?.toLowerCase() ?? "";

  return {
    contentType: ATTACHMENT_CONTENT_TYPES.has(contentType) ? contentType : "application/octet-stream",
    filename: sanitizeAttachmentFilename(filename) ?? `attachment-${index}${extensionForMimeCode(mimeCode)}`,
  };
};

export const documentFileFormats = ["pdf", "xml", "json", "package", "attachment"] as const;

export type DocumentFileFormat = (typeof documentFileFormats)[number];

export type DocumentFile = {
  body: string | Uint8Array<ArrayBuffer>;
  contentType: string;
  filename: string;
};

/**
 * One of the files the app offers for a document: `document.json`, the XML as it went over the network,
 * a PDF, the package of everything stored for it, or one of its attachments by `attachmentIndex`. The PDF
 * is the attached one `invoicePdfAttachment` picks, or a rendering of the document when none is attached.
 * Null for a document without XML or without that attachment; a PDF that has to be rendered and can't be
 * fails as the renderer does.
 */
export async function documentFile(
  document: PublicTransmittedDocumentWithLabels,
  format: DocumentFileFormat,
  attachmentIndex?: number | null
): Promise<DocumentFile | null> {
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
    case "pdf": {
      const attached = invoicePdfAttachment(document, await resolveDocumentAttachments(document));

      return {
        body: attached
          ? new Uint8Array(Buffer.from(attached.attachment.embeddedDocument!, "base64"))
          : new Uint8Array(await renderDocumentPdf(document)),
        contentType: "application/pdf",
        filename: `${document.id}.pdf`,
      };
    }
    case "attachment": {
      const attachment =
        attachmentIndex === null || attachmentIndex === undefined ? null : attachmentAt(await resolveDocumentAttachments(document), attachmentIndex);

      return attachment
        ? { body: new Uint8Array(Buffer.from(attachment.embeddedDocument!, "base64")), ...attachmentFileDetails(attachment, attachmentIndex!) }
        : null;
    }
    case "package":
      // A rendered PDF always, as the app's download does
      return {
        body: await buildDocumentPackage(document, { generatePdf: "always" }),
        contentType: "application/zip",
        filename: `${document.id}.zip`,
      };
  }
}
