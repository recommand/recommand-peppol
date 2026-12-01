import PostalMime, { type Address, type Email } from "postal-mime";
import { newImportFileId } from "@peppol/data/imports/file-ids";
import type { ImportFileUpload } from "@peppol/data/imports/files";
import { MAX_EMAIL_DEPTH } from "./config";
import { detectFileKind, fileFormat, MEDIA_TYPES } from "./file-kind";
import { bodyText } from "./text-sources";

// An email that is uploaded as a file (.eml), or that is attached to an email: its body
// and attachments become files of the import, taken from its MIME source.

/** A MIME message that cannot be parsed. */
export class EmailUnreadableError extends Error {
  constructor(cause: unknown) {
    super(`The email cannot be read: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "EmailUnreadableError";
  }
}

async function parseEmail(bytes: Uint8Array) {
  try {
    return await PostalMime.parse(bytes, { attachmentEncoding: "arraybuffer" });
  } catch (error) {
    throw new EmailUnreadableError(error);
  }
}

function contentBytes(content: ArrayBuffer | Uint8Array | string): Buffer {
  return typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content as ArrayBuffer);
}

/**
 * The body of an email as a file to store: the text of its HTML, which keeps the rows and
 * columns of its tables, else its plain text. Never the HTML itself: a user who downloads
 * the file and opens it would run its scripts and load its tracking images. The HTML stays
 * in the MIME source. Null for an email without text.
 */
export function bodyUpload(
  html: string | null | undefined,
  text: string | null | undefined,
  provenance: ImportFileUpload["provenance"],
): ImportFileUpload | null {
  const body = (html?.trim() ? bodyText(Buffer.from(html, "utf8"), MEDIA_TYPES.html) : "") || (text ?? "").trim();
  if (!body) {
    return null;
  }
  return {
    id: newImportFileId(),
    filename: "body.txt",
    mediaType: MEDIA_TYPES.text,
    format: "text",
    bytes: Buffer.from(body, "utf8"),
    provenance,
  };
}

/**
 * The body (the text of its HTML, else its plain text) and each attachment that is a
 * PDF, XML, xlsx or CSV file, as files derived from the MIME source with the id
 * `mimeFileId`. Each file gets its id here, so the files list in this order.
 *
 * An email that is forwarded inline is part of the body. An email that is attached (as
 * "forward as attachment" does) is a file of its own, and its body and attachments are
 * files derived from it, down to `MAX_EMAIL_DEPTH` emails inside the email of `level` 0.
 * An attached email that cannot be parsed is kept without its parts.
 */
export async function emailParts(bytes: Uint8Array, mimeFileId: string, level = 0): Promise<ImportFileUpload[]> {
  const email = await parseEmail(bytes);
  const provenance = { kind: "derived" as const, operation: "extract" as const, inputs: [{ fileId: mimeFileId, range: null }] };
  const uploads: ImportFileUpload[] = [];
  const body = bodyUpload(email.html, email.text, provenance);
  if (body) {
    uploads.push(body);
  }
  for (const [index, attachment] of email.attachments.entries()) {
    const content = contentBytes(attachment.content);
    const kind = detectFileKind(content, { filename: attachment.filename, mediaType: attachment.mimeType });
    if (!kind || (kind === "eml" && level >= MAX_EMAIL_DEPTH)) {
      continue;
    }
    const id = newImportFileId();
    uploads.push({
      id,
      filename: attachment.filename || `attachment-${index + 1}.${kind}`,
      mediaType: MEDIA_TYPES[kind],
      format: fileFormat(kind, content),
      bytes: content,
      provenance,
    });
    if (kind === "eml") {
      uploads.push(...(await attachedEmailParts(content, id, level + 1)));
    }
  }
  return uploads;
}

/** The parts of an attached email, or none when it cannot be parsed. */
export async function attachedEmailParts(bytes: Uint8Array, mimeFileId: string, level: number): Promise<ImportFileUpload[]> {
  try {
    return await emailParts(bytes, mimeFileId, level);
  } catch (error) {
    if (error instanceof EmailUnreadableError) return [];
    throw error;
  }
}

function addressText(address: Address | undefined): string | null {
  if (!address) return null;
  const mailboxes = address.group ?? [address];
  return mailboxes.map((mailbox) => (mailbox.name ? `${mailbox.name} <${mailbox.address}>` : mailbox.address)).join(", ") || null;
}

function headerText(email: Email): string {
  const lines = [
    ["From", addressText(email.from)],
    ["Date", email.date ?? null],
    ["Subject", email.subject?.trim() || null],
  ].filter((line): line is [string, string] => !!line[1]);
  return lines.map(([name, value]) => `${name}: ${value}`).join("\n");
}

/**
 * The sender, date and subject of an email, as header lines to put before its body: the
 * subject or the sender often names the customer or the order.
 */
export async function emailHeaderText(bytes: Uint8Array): Promise<string> {
  return headerText(await parseEmail(bytes));
}

/** An email as text: its sender, date and subject, and the text of its body. */
export async function emailText(bytes: Uint8Array): Promise<string> {
  const email = await parseEmail(bytes);
  const html = email.html?.trim() ? email.html : null;
  const body = html ? bodyText(Buffer.from(html, "utf8"), MEDIA_TYPES.html) : (email.text ?? "").trim();
  return [headerText(email), body].filter(Boolean).join("\n\n");
}

const DOCUMENT_MEDIA_TYPES: readonly string[] = [MEDIA_TYPES.pdf, MEDIA_TYPES.xml, MEDIA_TYPES.xlsx, MEDIA_TYPES.csv];
const BODY_MEDIA_TYPES: readonly string[] = [MEDIA_TYPES.html, MEDIA_TYPES.text];

/**
 * The files of an email to store: without the bodies, when a file of the email (also of
 * an attached email) is a PDF, XML, xlsx or CSV file. Then each body is a cover note,
 * which the models read from the MIME source as context (see `cover-email.ts`). A body is
 * stored only when it is the document: an order written in the email.
 */
export function withoutCoverNotes(uploads: ImportFileUpload[]): ImportFileUpload[] {
  return uploads.some((upload) => DOCUMENT_MEDIA_TYPES.includes(upload.mediaType))
    ? uploads.filter((upload) => !BODY_MEDIA_TYPES.includes(upload.mediaType))
    : uploads;
}
