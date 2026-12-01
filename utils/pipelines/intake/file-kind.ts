import { XMLValidator } from "fast-xml-parser";
import type { FileFormat } from "@peppol/types/intake";

const PDF_HEADER = Buffer.from("%PDF-");
// Readers accept a header after up to 1024 bytes of other content.
const PDF_HEADER_WINDOW = 1024;

/** Decode XML bytes as text, without a byte order mark. */
export function xmlText(bytes: Uint8Array): string {
  return new TextDecoder("utf-8").decode(bytes).replace(/^﻿/, "");
}

const ZIP_HEADER = Buffer.from("PK\x03\x04", "latin1");

/** The kinds of file that intake reads. */
export type FileKind = "pdf" | "xml" | "xlsx" | "csv" | "eml";

/** What the sender declared about a file: its name and its media type. */
export type DeclaredFile = { filename?: string | null; mediaType?: string | null };

/**
 * Whether a declared file is CSV. CSV has no signature, so its name or media type tells.
 * Excel on Windows declares a CSV file as application/vnd.ms-excel, so the name decides.
 */
function declaredCsv(declared: DeclaredFile | undefined): boolean {
  const mediaType = declared?.mediaType?.split(";")[0].trim().toLowerCase();
  return /\.csv$/i.test(declared?.filename?.trim() ?? "") || mediaType === "text/csv";
}

/** Whether a declared file is an email: its name ends in .eml, or its media type is message/rfc822. */
function declaredEmail(declared: DeclaredFile | undefined): boolean {
  const mediaType = declared?.mediaType?.split(";")[0].trim().toLowerCase();
  return /\.eml$/i.test(declared?.filename?.trim() ?? "") || mediaType === "message/rfc822";
}

/** Text that starts with a header field, such as `From: ...`: the start of a MIME message. */
function startsWithHeader(buffer: Buffer): boolean {
  return /^[!-9;-~]+:[ \t]/.test(buffer.subarray(0, 1000).toString("latin1"));
}

/**
 * What a file is, read from its content rather than from a declared media type: a PDF
 * by its header, XML when it is a well-formed XML document, an Excel workbook (xlsx) by
 * its parts. A workbook with macros (xlsm) is not read. CSV has no signature: a file that
 * is declared as CSV is CSV when it is text, without NUL bytes. An email (eml) has no
 * signature either: a file that is declared as one is an email when it starts with a
 * header field. Null for anything else.
 */
export function detectFileKind(bytes: Uint8Array, declared?: DeclaredFile): FileKind | null {
  const head = Buffer.from(bytes.subarray(0, PDF_HEADER_WINDOW + PDF_HEADER.length));
  if (head.indexOf(PDF_HEADER) !== -1) {
    return "pdf";
  }
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (head.subarray(0, ZIP_HEADER.length).equals(ZIP_HEADER)) {
    // The names of the parts of a ZIP file are stored as plain text.
    const workbook = buffer.includes("xl/workbook.xml") && !buffer.includes("xl/vbaProject.bin");
    return workbook ? "xlsx" : null;
  }
  if (declaredEmail(declared)) {
    return startsWithHeader(buffer) ? "eml" : null;
  }
  if (declaredCsv(declared)) {
    return buffer.includes(0) ? null : "csv";
  }
  const text = xmlText(bytes).trimStart();
  if (text.startsWith("<") && XMLValidator.validate(text) === true) {
    return "xml";
  }
  return null;
}

/** The syntax of an XML business document, by the namespace of its root element. */
export function xmlFormat(xml: string): FileFormat {
  const root = xml.match(/<(?!\?|!)([^\s>]+)[^>]*>/)?.[0] ?? "";
  if (root.includes("urn:oasis:names:specification:ubl:schema:xsd:")) {
    return "ubl";
  }
  if (root.includes("urn:un:unece:uncefact:data:standard:CrossIndustryInvoice")) {
    return "cii";
  }
  return "xml";
}

/** The format of a file of a kind. */
export function fileFormat(kind: FileKind, bytes: Uint8Array): FileFormat {
  return kind === "xml" ? xmlFormat(xmlText(bytes)) : kind === "eml" ? "mime" : kind;
}

export const MEDIA_TYPES = {
  pdf: "application/pdf",
  xml: "application/xml",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  eml: "message/rfc822",
  html: "text/html",
  text: "text/plain",
} as const;

/** The media types of the files whose text the models read: a spreadsheet or an email body. */
export const TEXT_SOURCE_MEDIA_TYPES: readonly string[] = [MEDIA_TYPES.xlsx, MEDIA_TYPES.csv, MEDIA_TYPES.html, MEDIA_TYPES.text];
