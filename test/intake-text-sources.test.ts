import { describe, expect, it } from "bun:test";
import JSZip from "jszip";
import { MAX_SPREADSHEET_UNCOMPRESSED_SIZE } from "@peppol/utils/pipelines/intake/config";
import { detectFileKind, fileFormat } from "@peppol/utils/pipelines/intake/file-kind";
import {
  bodyText,
  columnName,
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
  it("gives each visible sheet as cells with their addresses, formula results and numbers in full", async () => {
    expect(await spreadsheetText(await orderSheet())).toBe(
      [
        'Sheet "Order & Co":',
        "```text",
        'A1="Order number" B1="PO-2026-001"',
        'A2="Order date" B2="2026-11-30"',
        'A4="Article" B4="Description" C4="Quantity" D4="Price" E4="Amount"',
        'A5="A-1" B5="Flour, ""type 55""" C5="20" D5="1.5" E5="30"',
        'A6="A-2" B6="Sugar white" C6="0.3"',
        'A8="Deliver before noon"',
        "```",
      ].join("\n"),
    );
  });

  it("names the column of a value after an empty cell, so a model needs not count empty cells", async () => {
    const xlsx = await buildXlsx([{ name: "Order", rows: [["Article", "Pallet", "Layer", "Carton"], ["A-1", null, "2"], ["A-2", null, null, "8"]] }]);
    expect(await spreadsheetText(xlsx)).toBe(
      ['Sheet "Order":', "```text", 'A1="Article" B1="Pallet" C1="Layer" D1="Carton"', 'A2="A-1" C2="2"', 'A3="A-2" D3="8"', "```"].join("\n"),
    );
    expect([0, 25, 26, 51, 52, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "AZ", "BA", "ZZ", "AAA"]);
  });

  it("uses a longer fence when a cell holds backticks", async () => {
    const xlsx = await buildXlsx([{ name: "Notes", rows: [["```code```"]] }]);
    expect(await spreadsheetText(xlsx)).toBe('Sheet "Notes":\n````text\nA1="```code```"\n````');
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
  it("reads semicolons and Windows-1252, and writes the cells of each record", () => {
    const bytes = Buffer.from("Artikel;Omschrijving;Aantal;Prijs\r\nA-1;\"Bloem; fijn\";20;1,50\r\n\r\nA-2;Crème;3;2,00\r\n", "latin1");
    expect(csvText(bytes)).toBe(
      ["```text", 'A1="Artikel" B1="Omschrijving" C1="Aantal" D1="Prijs"', 'A2="A-1" B2="Bloem; fijn" C2="20" D2="1,50"', 'A4="A-2" B4="Crème" C4="3" D4="2,00"', "```"].join("\n"),
    );
  });

  it("reads UTF-8 with a byte order mark, and quoted values with line breaks and quotes", () => {
    const bytes = Buffer.from('﻿name,note\n"Café","say ""hi""\nthen go"\n', "utf8");
    expect(parseCsv('a,"b\nc",d', ",")).toEqual([["a", "b\nc", "d"]]);
    expect(csvText(bytes)).toBe(["```text", 'A1="name" B1="note"', 'A2="Café" B2="say ""hi""', 'then go"', "```"].join("\n"));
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
