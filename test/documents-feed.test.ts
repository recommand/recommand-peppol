import { describe, expect, it } from "bun:test";
import {
  InvalidDocumentCursorError,
  TRANSMITTED_DOCUMENT_SORTS,
  decodeDocumentCursor,
  encodeDocumentCursor,
  sortNeedsCursorKey,
} from "../data/transmitted-documents-cursor";
import { mergeDocumentPages, removeDocumentsByIds } from "../lib/client/documents-feed";

describe("document feed cursor codec", () => {
  it("round-trips cursors for every supported sort order", () => {
    const createdAt = "2026-03-01T10:00:00.123456Z";
    for (const sort of TRANSMITTED_DOCUMENT_SORTS) {
      const key =
        sort === "amount" || sort === "-amount"
          ? "1250.75"
          : sortNeedsCursorKey(sort)
            ? "acme bv"
            : undefined;
      const token = encodeDocumentCursor({
        sort,
        createdAt,
        id: "doc_01JTEST",
        ...(key !== undefined ? { key } : {}),
      });
      const decoded = decodeDocumentCursor(token, sort);
      expect(decoded.sort).toBe(sort);
      expect(decoded.createdAt).toBe(createdAt);
      expect(decoded.id).toBe("doc_01JTEST");
      if (sortNeedsCursorKey(sort)) {
        expect(decoded.key).toBe(key);
      } else {
        expect(decoded.key).toBeUndefined();
      }
    }
  });

  it("supports null sort keys for nullable sort fields", () => {
    for (const sort of ["number", "-number", "counterparty", "-counterparty", "amount", "-amount"] as const) {
      const token = encodeDocumentCursor({
        sort,
        createdAt: "2026-03-01T10:00:00.000000Z",
        id: "doc_null",
        key: null,
      });
      expect(decodeDocumentCursor(token, sort).key).toBeNull();
    }
  });

  it("rejects mismatched sort orders", () => {
    const token = encodeDocumentCursor({
      sort: "-createdAt",
      createdAt: "2026-03-01T10:00:00.000000Z",
      id: "doc_1",
    });
    expect(() => decodeDocumentCursor(token, "createdAt")).toThrow(InvalidDocumentCursorError);
    expect(() => decodeDocumentCursor(token, "amount")).toThrow(InvalidDocumentCursorError);
  });

  it("rejects malformed tokens and tampered fields", () => {
    expect(() => decodeDocumentCursor("", "-createdAt")).toThrow(InvalidDocumentCursorError);
    expect(() => decodeDocumentCursor("not-valid-json", "-createdAt")).toThrow(InvalidDocumentCursorError);

    const badTimestamp = Buffer.from(
      JSON.stringify({ v: 1, sort: "-createdAt", createdAt: "2026-99-99T00:00:00Z", id: "doc_1" }),
      "utf8"
    ).toString("base64url");
    expect(() => decodeDocumentCursor(badTimestamp, "-createdAt")).toThrow(InvalidDocumentCursorError);

    const badAmount = Buffer.from(
      JSON.stringify({ v: 1, sort: "-amount", createdAt: "2026-03-01T10:00:00Z", id: "doc_1", key: "10; DROP TABLE x" }),
      "utf8"
    ).toString("base64url");
    expect(() => decodeDocumentCursor(badAmount, "-amount")).toThrow(InvalidDocumentCursorError);

    const missingKey = Buffer.from(
      JSON.stringify({ v: 1, sort: "number", createdAt: "2026-03-01T10:00:00Z", id: "doc_1" }),
      "utf8"
    ).toString("base64url");
    expect(() => decodeDocumentCursor(missingKey, "number")).toThrow(InvalidDocumentCursorError);
  });
});

describe("mergeDocumentPages", () => {
  it("appends new pages while deduplicating repeated IDs in place", () => {
    const page1 = [
      { id: "doc_1", label: "old-1" },
      { id: "doc_2", label: "old-2" },
    ];
    const page2 = [
      { id: "doc_2", label: "fresh-2" },
      { id: "doc_3", label: "new-3" },
      { id: "doc_3", label: "duplicate-in-batch" },
    ];

    expect(mergeDocumentPages(page1, page2)).toEqual([
      { id: "doc_1", label: "old-1" },
      { id: "doc_2", label: "fresh-2" },
      { id: "doc_3", label: "duplicate-in-batch" },
    ]);
  });

  it("deduplicates an initial batch when existing is empty", () => {
    expect(
      mergeDocumentPages([], [
        { id: "doc_1", v: 1 },
        { id: "doc_1", v: 2 },
        { id: "doc_2", v: 3 },
      ])
    ).toEqual([
      { id: "doc_1", v: 1 },
      { id: "doc_2", v: 3 },
    ]);
  });
});

describe("removeDocumentsByIds", () => {
  it("removes matching items and reports exact count removed", () => {
    const docs = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(removeDocumentsByIds(docs, new Set(["b", "missing"]))).toEqual({
      documents: [{ id: "a" }, { id: "c" }],
      removedCount: 1,
    });
  });
});
