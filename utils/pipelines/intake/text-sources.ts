import JSZip from "jszip";
import readXlsxFile, { type CellValue, type Sheet } from "read-excel-file/node";
import { convert } from "html-to-text";
import { MAX_SPREADSHEET_UNCOMPRESSED_SIZE } from "./config";
import { MEDIA_TYPES } from "./file-kind";

// The text that the models read of a file without pages: a spreadsheet, a CSV file or the
// body of an email. Tabular data becomes one fenced block per sheet, with one line per
// row: each cell that is not empty, as its address and its value. The address tells the
// column of a value, so a model needs not count empty cells.

/** A file whose text cannot be read: damaged, locked with a password, or too large when unpacked. */
export class TextSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TextSourceError";
  }
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;

/**
 * The size of the files of a ZIP archive when unpacked, read from its central directory
 * without unpacking anything. An xlsx workbook is a ZIP archive; this refuses a small
 * file that unpacks to gigabytes before a reader unpacks it.
 */
export function zipUnpackedSize(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end of central directory record is at least 22 bytes, followed by a comment of at most 65535.
  let eocd = -1;
  for (let offset = bytes.byteLength - 22; offset >= Math.max(0, bytes.byteLength - 22 - 65535); offset--) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) {
    throw new TextSourceError("The file is not a readable ZIP archive.");
  }
  const entries = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  let total = 0;
  for (let index = 0; index < entries; index++) {
    if (offset + 46 > bytes.byteLength || view.getUint32(offset, true) !== CENTRAL_HEADER_SIGNATURE) {
      throw new TextSourceError("The file is not a readable ZIP archive.");
    }
    const size = view.getUint32(offset + 24, true);
    // 0xFFFFFFFF means that a ZIP64 field holds the size: more than 4 GB.
    total += size === 0xffffffff ? Number.POSITIVE_INFINITY : size;
    offset += 46 + view.getUint16(offset + 28, true) + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  return total;
}

/** How the text of a spreadsheet or a CSV file is written, for a model that reads it. */
export const CELL_FORMAT =
  'The text has one block per sheet, with one line per row. Each cell that is not empty is written as its address and its value in quotes, such as C12="Flour": C is the column and 12 the row. Empty cells are left out. The column of a value is the letter of its address: its header is the cell with the same letter in the header row.';

/** The letters of a column, counting from 0: A to Z, then AA, AB and so on. */
export function columnName(index: number): string {
  let name = "";
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  }
  return name;
}

/**
 * Rows as lines of cells: each cell that is not empty as its address and its value in
 * quotes, such as `C12="Flour"`. In CSV, an empty cell was only a delimiter: on an order
 * sheet with the columns pallet, layer and carton, a model counted the delimiters wrong
 * and read a number of layers as cartons. The quotes keep each value apart from the
 * next, so a check that looks for a printed amount as a whole number, not as part of a
 * longer one such as 1,598.48, finds it; and a decimal comma reads as one value.
 */
function cellLines(rows: { number: number; values: string[] }[]): string {
  return rows
    .map(({ number, values }) =>
      values
        .flatMap((value, index) => (value === "" ? [] : [`${columnName(index)}${number}="${value.replace(/"/g, '""')}"`]))
        .join(" "),
    )
    .join("\n");
}

/** A fenced block, with a fence longer than any run of backticks in the text. */
function fenced(text: string, language: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${language}\n${text}\n${fence}`;
}

/** A number in full, as Excel keeps it: 15 significant digits, so 0.1 + 0.2 is 0.3. */
function numberText(value: number): string {
  return String(Number(value.toPrecision(15)));
}

function dateText(value: Date): string {
  const iso = value.toISOString();
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso.slice(0, 16);
}

/** The value of a cell as text: the cached result of a formula (formulas are never computed), a date as YYYY-MM-DD. */
function cellText(value: CellValue | null): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return numberText(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (value instanceof Date) return dateText(value);
  return String(value);
}

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** The names of the hidden sheets of a workbook, from the `state` of each sheet in `xl/workbook.xml`. */
async function hiddenSheets(bytes: Uint8Array): Promise<Set<string>> {
  const workbook = await (await JSZip.loadAsync(bytes)).file("xl/workbook.xml")?.async("string");
  const hidden = new Set<string>();
  for (const [sheet] of workbook?.matchAll(/<(?:\w+:)?sheet\b[^>]*>/g) ?? []) {
    const name = sheet.match(/\bname="([^"]*)"/)?.[1];
    if (name && /\bstate="(hidden|veryHidden)"/.test(sheet)) {
      hidden.add(name.replace(/&(\w+);/g, (entity, key: string) => XML_ENTITIES[key] ?? entity));
    }
  }
  return hidden;
}

/**
 * The visible sheets of an xlsx workbook, each as a block of cells under its name. A merged
 * cell gives its value once. A hidden sheet is left out: the models read what a person
 * sees when they open the file. Numbers are given in full, not with the decimals of their
 * number format: 1.50 is 1.5.
 */
export async function spreadsheetText(bytes: Uint8Array): Promise<string> {
  if (zipUnpackedSize(bytes) > MAX_SPREADSHEET_UNCOMPRESSED_SIZE) {
    throw new TextSourceError(
      `The spreadsheet is larger than ${MAX_SPREADSHEET_UNCOMPRESSED_SIZE / 1024 / 1024} MB when unpacked.`,
    );
  }
  let sheets: Sheet[];
  let hidden: Set<string>;
  try {
    sheets = await readXlsxFile(Buffer.from(bytes));
    hidden = await hiddenSheets(bytes);
  } catch (error) {
    throw new TextSourceError(`The spreadsheet cannot be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  const blocks: string[] = [];
  for (const { sheet, data } of sheets) {
    if (hidden.has(sheet)) continue;
    // The data starts at row 1 and column A, empty rows included, so its index gives the row number.
    const rows = data
      .map((row, index) => ({ number: index + 1, values: row.map((value) => cellText(value).trim()) }))
      .filter((row) => row.values.some((value) => value !== ""));
    if (rows.length > 0) {
      blocks.push(`Sheet "${sheet}":\n${fenced(cellLines(rows), "text")}`);
    }
  }
  return blocks.join("\n\n");
}

/** Text in UTF-8, or else in Windows-1252, which Excel writes in Western Europe; without a byte order mark. */
function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, "");
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const DELIMITERS = [",", ";", "\t", "|"];

/** The delimiter of CSV text: the candidate that occurs most often outside quotes on the first line. */
function csvDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim() !== "") ?? "";
  const unquoted = firstLine.replace(/"[^"]*"/g, "");
  let best = ",";
  let bestCount = 0;
  for (const delimiter of DELIMITERS) {
    const count = unquoted.split(delimiter).length - 1;
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

/** The records of CSV text (RFC 4180): quoted values may hold delimiters, quotes and line breaks. */
export function parseCsv(text: string, delimiter: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        value += '"';
        index++;
      } else if (char === '"') {
        quoted = false;
      } else {
        value += char;
      }
    } else if (char === '"' && value === "") {
      quoted = true;
    } else if (char === delimiter) {
      record.push(value);
      value = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      record.push(value);
      records.push(record);
      record = [];
      value = "";
    } else {
      value += char;
    }
  }
  if (value !== "" || record.length > 0) {
    record.push(value);
    records.push(record);
  }
  return records;
}

/**
 * A CSV file as one block of cells, as a spreadsheet: column A is the first value of a
 * record, and the row is the number of the record. Any delimiter and character set.
 * Values are kept as written, also a decimal comma.
 */
export function csvText(bytes: Uint8Array): string {
  const text = decodeText(bytes);
  const rows = parseCsv(text, csvDelimiter(text))
    .map((values, index) => ({ number: index + 1, values: values.map((value) => value.trim()) }))
    .filter((row) => row.values.some((value) => value !== ""));
  return rows.length > 0 ? fenced(cellLines(rows), "text") : "";
}

/**
 * The text of an email body: HTML as text, with images and the addresses of links left
 * out. Each table keeps its rows and columns, aligned; a layout table of the email shows
 * as its content.
 */
export function bodyText(bytes: Uint8Array, mediaType: string): string {
  const text = decodeText(bytes);
  if (mediaType !== MEDIA_TYPES.html) {
    return text.trim();
  }
  return convert(text, {
    wordwrap: false,
    selectors: [
      { selector: "img", format: "skip" },
      { selector: "a", options: { ignoreHref: true } },
      { selector: "table", format: "dataTable", options: { uppercaseHeaderCells: false, maxColumnWidth: 1000 } },
    ],
  })
    // Empty paragraphs of a mail client give runs of blank lines.
    .replace(/\n\s*\n(\s*\n)+/g, "\n\n")
    .trim();
}

/** The text of a spreadsheet, a CSV file or an email body, by its media type. */
export async function readSourceText(bytes: Uint8Array, mediaType: string): Promise<string> {
  if (mediaType === MEDIA_TYPES.xlsx) return await spreadsheetText(bytes);
  if (mediaType === MEDIA_TYPES.csv) return csvText(bytes);
  return bodyText(bytes, mediaType);
}
