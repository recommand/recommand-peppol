import { z } from "zod";

/** The orders the documents list can be sorted in; a leading `-` sorts descending. */
export const TRANSMITTED_DOCUMENT_SORTS = [
  "createdAt",
  "-createdAt",
  "number",
  "-number",
  "counterparty",
  "-counterparty",
  "amount",
  "-amount",
] as const;
export type TransmittedDocumentSort = (typeof TRANSMITTED_DOCUMENT_SORTS)[number];

export interface DocumentListCursor {
  v: 1;
  sort: TransmittedDocumentSort;
  createdAt: string;
  id: string;
  key?: string | null;
}

const ISO_UTC_MICRO_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const NUMERIC_REGEX = /^-?\d+(?:\.\d+)?$/;

const documentListCursorSchema = z.object({
  v: z.literal(1),
  sort: z.enum(TRANSMITTED_DOCUMENT_SORTS),
  createdAt: z
    .string()
    .regex(ISO_UTC_MICRO_REGEX)
    .refine((value) => !Number.isNaN(Date.parse(value)), "Invalid timestamp"),
  id: z.string().min(1),
  key: z.string().nullable().optional(),
});

export class InvalidDocumentCursorError extends Error {
  constructor(message = "Invalid cursor") {
    super(message);
    this.name = "InvalidDocumentCursorError";
  }
}

export function sortNeedsCursorKey(sort: TransmittedDocumentSort): boolean {
  return sort !== "createdAt" && sort !== "-createdAt";
}

export function encodeDocumentCursor(cursor: Omit<DocumentListCursor, "v">): string {
  const payload: DocumentListCursor = sortNeedsCursorKey(cursor.sort)
    ? {
        v: 1,
        sort: cursor.sort,
        createdAt: cursor.createdAt,
        id: cursor.id,
        key: cursor.key ?? null,
      }
    : {
        v: 1,
        sort: cursor.sort,
        createdAt: cursor.createdAt,
        id: cursor.id,
      };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

export function decodeDocumentCursor(
  raw: string,
  expectedSort: TransmittedDocumentSort
): DocumentListCursor {
  if (!raw || raw.length > 4096) {
    throw new InvalidDocumentCursorError();
  }

  let parsedJson: unknown;
  try {
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    parsedJson = JSON.parse(decoded);
  } catch {
    throw new InvalidDocumentCursorError();
  }

  const parsed = documentListCursorSchema.safeParse(parsedJson);
  if (!parsed.success) {
    throw new InvalidDocumentCursorError();
  }

  const cursor = parsed.data;
  if (cursor.sort !== expectedSort) {
    throw new InvalidDocumentCursorError();
  }

  if (sortNeedsCursorKey(expectedSort)) {
    if (cursor.key === undefined) {
      throw new InvalidDocumentCursorError();
    }
    if (
      (expectedSort === "amount" || expectedSort === "-amount") &&
      cursor.key !== null &&
      !NUMERIC_REGEX.test(cursor.key)
    ) {
      throw new InvalidDocumentCursorError();
    }
  } else if (cursor.key !== undefined) {
    throw new InvalidDocumentCursorError();
  }

  return cursor;
}
