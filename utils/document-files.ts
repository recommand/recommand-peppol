import type { DocumentLanguage } from "@peppol/utils/document-language";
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
import { canRenderStoredDocument, renderDocumentPdf } from "@peppol/utils/stored-document-renderer";
import { addDocumentAttachments, type PdfGenerationMode } from "@peppol/utils/document-archive-files";
import { generatedPdfAttachment } from "@peppol/utils/generated-pdf";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";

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
 * the original payload when there is one, each binary attachment, and an `auto-generated.pdf` as
 * `generatePdf` asks (see `addDocumentAttachments`).
 *
 * When `signal` aborts, for example because the client that asked for the package has gone, the build stops
 * at its next step and rejects with the signal's reason, rather than finishing a zip nobody receives.
 */
export async function buildDocumentPackage(
  document: PublicTransmittedDocumentWithLabels,
  { generatePdf, language, signal }: { generatePdf: PdfGenerationMode; language?: DocumentLanguage; signal?: AbortSignal }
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

  await addDocumentAttachments(zip, document, attachments, {
    generatePdf,
    language,
    reservedNames: ["document.json", "document.xml", originalPayloadFilename(document.originalPayloadContainerFormat)],
  });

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

/** How the attached PDF was picked: generated from the document when it was sent, named or described as the invoice, the only PDF attached, or the first of several. */
export type PdfMatch = "first" | "generated" | "named" | "only";

export type InvoicePdfAttachment = IndexedAttachment & { match: PdfMatch };

/**
 * The attached PDF to serve as the invoice or credit note: the sender's own PDF is the invoice as it was
 * issued, so one is served whenever there is one. In this order: the PDF we generated when the document was
 * sent; the first PDF whose description or file
 * name calls it the invoice exactly, or whose file name is the document number, or the only one whose
 * reference ID is, since some senders give every attachment the document number as its ID; the only PDF
 * whose description or file name holds the word for it among others, since annexes are described that way
 * too; the only PDF whose file name holds the number on its own, since senders often put the number in the
 * name of every attachment; the only PDF attached; and otherwise the first. A PDF whose description names
 * something else never counts as named through its file name or reference ID. Null only when no PDF is
 * attached, and the PDF is rendered from the document's data instead.
 */
export const invoicePdfAttachment = (
  document: Pick<PublicTransmittedDocumentWithLabels, "generatedPdfAttachment" | "language" | "parsed" | "type">,
  attachments: Attachment[]
): InvoicePdfAttachment | null => {
  const generated = generatedPdfAttachment(document, attachments);
  if (generated) {
    return { ...generated, match: "generated" };
  }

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

const MAX_PARTY_IN_FILENAME = 60;
const MAX_DOCUMENT_NUMBER_IN_FILENAME = 100;

/**
 * Text the sender chose, as part of a file name: letters without accents, digits, `.` and `-`, which every
 * operating system accepts and a `Content-Disposition` header carries as it is, with spaces and anything
 * else as a single `_`. Empty when nothing is left.
 */
const filenamePart = (text: string | null | undefined, maxLength: number) =>
  (text ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^A-Za-z0-9.-]+/g, "_")
    // "2026 - 001" keeps its hyphen, not the spaces around it
    .replace(/_*-[-_]*/g, "-")
    .slice(0, maxLength)
    .replace(/^[-._]+|[-._]+$/g, "");

/**
 * The name, without extension, a file downloaded for a document gets: the other party, the document's
 * number and its ID, joined by `-`, such as `Acme_NV-INV-2026-001-doc_01JQZ8X0M4T7RB6K9V2NDHW3PA`, so the
 * files of several documents can be told apart and never share a name. The other party is the one the
 * team exchanged the document with: the receiver of a document it sent, and the sender of one it received.
 * The party or the number is left out when the document doesn't have it, leaving just the ID at least.
 */
export const documentDownloadName = (document: Pick<PublicTransmittedDocumentWithLabels, "direction" | "id" | "parsed" | "type">) => {
  const documentType = document.parsed ? getDocumentType(document.type) : undefined;
  const parties = documentType?.extractCounterparties(document.parsed as never);
  const party = filenamePart(document.direction === "outgoing" ? parties?.receiverName : parties?.senderName, MAX_PARTY_IN_FILENAME);
  const number = filenamePart(documentType?.extractDocumentNumber(document.parsed as never), MAX_DOCUMENT_NUMBER_IN_FILENAME);

  return [party, number, document.id].filter(Boolean).join("-");
};

/**
 * A document's PDF as one file to download: the PDF generated when it was sent, or a new rendering when that
 * one isn't in the `language` asked for; else the PDF its sender attached; when the sender attached several,
 * all of them in a zip, as none of them is certain to be the invoice; and when none is attached, a rendering
 * of the document. Null when no PDF is attached and the document's type has no rendering or its contents
 * couldn't be read. The file is named by `documentDownloadName`.
 */
export async function documentPdfDownload(
  document: PublicTransmittedDocumentWithLabels,
  { language, signal }: { language?: DocumentLanguage; signal?: AbortSignal } = {}
): Promise<DocumentFile | null> {
  signal?.throwIfAborted();
  const name = documentDownloadName(document);
  const attachments = await resolveDocumentAttachments(document, { signal });
  signal?.throwIfAborted();
  const generated = generatedPdfAttachment(document, attachments);
  const pdfs = generated
    ? [generatedPdfAttachment(document, attachments, language)?.attachment].filter((pdf) => pdf !== undefined)
    : attachments.filter(isPdf);

  if (pdfs.length === 1) {
    return {
      body: new Uint8Array(Buffer.from(pdfs[0]!.embeddedDocument!, "base64")),
      contentType: "application/pdf",
      filename: `${name}.pdf`,
    };
  }

  if (pdfs.length > 1) {
    const zip = new JSZip();
    const pdfFilename = createAttachmentFilenameAllocator([]);
    for (const pdf of pdfs) {
      zip.file(pdfFilename(pdf), Buffer.from(pdf.embeddedDocument!, "base64"));
    }

    return {
      body: new Uint8Array(await zip.generateAsync({ type: "nodebuffer" })),
      contentType: "application/zip",
      filename: `${name}.zip`,
    };
  }

  if (!canRenderStoredDocument(document)) {
    return null;
  }
  signal?.throwIfAborted();

  return {
    body: new Uint8Array(await renderDocumentPdf(document, { language })),
    contentType: "application/pdf",
    filename: `${name}.pdf`,
  };
}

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
