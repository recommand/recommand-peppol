import { describe, expect, it } from "bun:test";
import JSZip from "jszip";
import { MAX_SPREADSHEET_UNCOMPRESSED_SIZE } from "@peppol/utils/pipelines/intake/config";
import { detectFileKind, fileFormat } from "@peppol/utils/pipelines/intake/file-kind";
import {
  bodyText,
  csvText,
  parseCsv,
  spreadsheetText,
  TextSourceError,
  zipUnpackedSize,
} from "@peppol/utils/pipelines/intake/text-sources";
import { buildXlsx } from "./intake/fixtures";

const orderSheet = () =>
  buildXlsx([
    {
      name: "Order & Co",
      rows: [
        ["Order number", "PO-2026-001"],
        ["Order date", new Date(Date.UTC(2026, 10, 30))],
        [],
        ["Article", "Description", "Quantity", "Price", "Amount"],
        ["A-1", 'Flour, "type 55"', 20, 1.5, { formula: "C5*D5", result: 30 }],
        ["A-2", "Sugar white", 0.1 + 0.2],
        [],
        ["Deliver before noon", null, null],
      ],
      merges: ["A8:C8"],
    },
    { name: "Prices & Co", rows: [["A-1", 1.5]], hidden: true },
  ]);

describe("file kinds", () => {
  it("tells an xlsx workbook from its parts, and refuses one with macros", async () => {
    const xlsx = await orderSheet();
    expect(detectFileKind(xlsx)).toBe("xlsx");
    expect(fileFormat("xlsx", xlsx)).toBe("xlsx");
    const zip = await JSZip.loadAsync(xlsx);
    zip.file("xl/vbaProject.bin", "macros");
    expect(detectFileKind(await zip.generateAsync({ type: "nodebuffer" }))).toBeNull();
    const other = new JSZip();
    other.file("readme.txt", "hello");
    expect(detectFileKind(await other.generateAsync({ type: "nodebuffer" }))).toBeNull();
  });

  it("takes text as CSV only when its name or media type says so", () => {
    const csv = Buffer.from("a;b\n1;2\n");
    expect(detectFileKind(csv)).toBeNull();
    expect(detectFileKind(csv, { filename: "order.CSV", mediaType: "application/vnd.ms-excel" })).toBe("csv");
    expect(detectFileKind(csv, { filename: "export", mediaType: "text/csv; charset=utf-8" })).toBe("csv");
    expect(detectFileKind(Buffer.from([0x61, 0x00, 0x62]), { filename: "order.csv" })).toBeNull();
  });
});

describe("spreadsheet text", () => {
  it("gives each visible sheet as CSV with row numbers, formula results and numbers in full", async () => {
    expect(await spreadsheetText(await orderSheet())).toBe(
      [
        'Sheet "Order & Co":',
        "```csv",
        '1,"Order number","PO-2026-001"',
        '2,"Order date","2026-11-30"',
        '4,"Article","Description","Quantity","Price","Amount"',
        '5,"A-1","Flour, ""type 55""","20","1.5","30"',
        '6,"A-2","Sugar white","0.3"',
        '8,"Deliver before noon"',
        "```",
      ].join("\n"),
    );
  });

  it("uses a longer fence when a cell holds backticks", async () => {
    const xlsx = await buildXlsx([{ name: "Notes", rows: [["```code```"]] }]);
    expect(await spreadsheetText(xlsx)).toBe('Sheet "Notes":\n````csv\n1,"```code```"\n````');
  });

  it("gives no text for a workbook without values", async () => {
    expect(await spreadsheetText(await buildXlsx([{ name: "Empty", rows: [] }]))).toBe("");
  });

  it("refuses a workbook that unpacks to more than the limit, before unpacking it", async () => {
    const zip = await JSZip.loadAsync(await orderSheet());
    zip.file("xl/media/padding.bin", Buffer.alloc(MAX_SPREADSHEET_UNCOMPRESSED_SIZE + 1));
    const bomb = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    expect(bomb.byteLength).toBeLessThan(1024 * 1024);
    expect(zipUnpackedSize(bomb)).toBeGreaterThan(MAX_SPREADSHEET_UNCOMPRESSED_SIZE);
    expect(spreadsheetText(bomb)).rejects.toBeInstanceOf(TextSourceError);
  });

  it("refuses a damaged workbook as unreadable", async () => {
    const xlsx = await orderSheet();
    expect(spreadsheetText(xlsx.subarray(0, xlsx.byteLength / 2))).rejects.toBeInstanceOf(TextSourceError);
  });
});

describe("CSV text", () => {
  it("reads semicolons and Windows-1252, and writes commas with record numbers", () => {
    const bytes = Buffer.from("Artikel;Omschrijving;Aantal;Prijs\r\nA-1;\"Bloem; fijn\";20;1,50\r\n\r\nA-2;Crème;3;2,00\r\n", "latin1");
    expect(csvText(bytes)).toBe(
      ["```csv", '1,"Artikel","Omschrijving","Aantal","Prijs"', '2,"A-1","Bloem; fijn","20","1,50"', '4,"A-2","Crème","3","2,00"', "```"].join("\n"),
    );
  });

  it("reads UTF-8 with a byte order mark, and quoted values with line breaks and quotes", () => {
    const bytes = Buffer.from('﻿name,note\n"Café","say ""hi""\nthen go"\n', "utf8");
    expect(parseCsv('a,"b\nc",d', ",")).toEqual([["a", "b\nc", "d"]]);
    expect(csvText(bytes)).toBe(["```csv", '1,"name","note"', '2,"Café","say ""hi""', 'then go"', "```"].join("\n"));
  });

  it("gives no text for an empty file", () => {
    expect(csvText(Buffer.from("\n ;\n"))).toBe("");
  });
});

describe("printed amounts in CSV text", () => {
  it("lets the check of a printed total find an amount in a cell", async () => {
    const { unprintedTotalIssues } = await import("@peppol/utils/type-repository/document-types/billing-intake");
    // A cell formatted as 1,214.50 gives 1214.5.
    const xlsx = await buildXlsx([{ name: "Invoice", rows: [["Total", 1598.48, 1214.5]] }]);
    const text = await spreadsheetText(xlsx);
    expect(unprintedTotalIssues({ totals: { taxInclusiveAmount: "1598.48", payableAmount: "1214.50" } }, text)).toEqual([]);
    expect(unprintedTotalIssues({ totals: { taxInclusiveAmount: "598.48" } }, text)).toHaveLength(1);
    // 1214.5 is not printed in 1214.55.
    expect(unprintedTotalIssues({ totals: { taxInclusiveAmount: "1214.50" } }, '1,"Total","1214.55"')).toHaveLength(1);
  });
});

describe("email body text", () => {
  it("reads HTML as text with its tables, without images and link addresses", () => {
    const html = Buffer.from(
      '<p>Hello,</p><p>Please deliver:</p><table><tr><th>Article</th><th>Qty</th></tr><tr><td>A-1</td><td>20</td></tr></table><img src="cid:logo"><p><a href="https://example.com/track">Track</a></p>',
    );
    const text = bodyText(html, "text/html");
    expect(text).toContain("Please deliver:");
    expect(text).toMatch(/A-1\s+20/);
    expect(text).toContain("Track");
    expect(text).not.toContain("https://example.com");
    expect(text).not.toContain("cid:logo");
  });

  it("keeps plain text as it is", () => {
    expect(bodyText(Buffer.from("  Order PO-1\n20 x A-1\n"), "text/plain")).toBe("Order PO-1\n20 x A-1");
  });
});
