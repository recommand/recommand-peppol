import { describe, expect, it } from "bun:test";
import JSZip from "jszip";
import type { PdfMatch } from "@peppol/utils/document-files";
import { documentDownloadName, documentPdfDownload, invoicePdfAttachment } from "@peppol/utils/document-files";

// Which attached PDF the `pdf` download serves as the invoice or credit note, and how it was picked

const pdf = (filename: string, more: { description?: string; embeddedDocument?: string; id?: string } = {}) => ({
  embeddedDocument: "JVBERi0=",
  filename,
  id: filename,
  mimeCode: "application/pdf",
  ...more,
});

const pickedFrom = (invoiceNumber: string, attachments: object[]): [number, PdfMatch] | null => {
  const picked = invoicePdfAttachment({ parsed: { invoiceNumber }, type: "invoice" } as never, attachments as never);

  return picked ? [picked.index, picked.match] : null;
};

describe("the attached PDF served as the invoice", () => {
  it.each([
    ["a file name that is the number, over one that only holds it", "INV-1", [pdf("Timesheet INV-1.pdf"), pdf("INV-1.pdf")], [1, "named"]],
    ["a reference ID that is the number", "INV-1", [pdf("terms.pdf"), pdf("scan.pdf", { id: "INV-1" })], [1, "named"]],
    ["the first, when two have the number as their reference ID", "INV-1", [pdf("scan-1.pdf", { id: "INV-1" }), pdf("scan-2.pdf", { id: "INV-1" })], [0, "first"]],
    [
      "the first, as a PDF described as something else isn't named by its reference ID",
      "INV-1",
      [pdf("terms.pdf", { description: "General terms", id: "INV-1" }), pdf("scan.pdf")],
      [0, "first"],
    ],
    [
      "the invoice, when every attachment has the number as its reference ID",
      "INV-1",
      [pdf("terms.pdf", { description: "General terms", id: "INV-1" }), pdf("invoice.pdf", { id: "INV-1" })],
      [1, "named"],
    ],
    [
      "a description naming the invoice, over a file name holding the number",
      "INV-5",
      [pdf("INV-5 timesheet.pdf"), pdf("scan.pdf", { description: "Invoice INV-5" })],
      [1, "named"],
    ],
    [
      "a description naming the credit note in another language",
      "CN-5",
      [pdf("terms.pdf", { description: "General terms" }), pdf("scan.pdf", { description: "Creditnota" })],
      [1, "named"],
    ],
    ["a file name naming the invoice, over one holding the number", "1", [pdf("bijlage 1.pdf"), pdf("factuur.pdf")], [1, "named"]],
    ["the only file name holding the number", "INV-5", [pdf("INV-5 timesheet.pdf"), pdf("terms.pdf", { description: "General terms" })], [0, "named"]],
    ["the first, when two file names hold the number", "INV-5", [pdf("INV-5 timesheet.pdf"), pdf("INV-5 delivery note.pdf")], [0, "first"]],
    ["the first, as a file name holding a longer number doesn't hold this one", "INV-1", [pdf("terms.pdf"), pdf("INV-10.pdf")], [0, "first"]],
    [
      "a description naming the invoice, over one holding a longer number",
      "INV-1",
      [pdf("scan-1.pdf", { description: "Factuur INV-10" }), pdf("scan-2.pdf", { description: "Factuur INV-1" })],
      [1, "named"],
    ],
    [
      "a description naming the invoice, over an annex described with the word for it",
      "INV-1",
      [pdf("bijlage.pdf", { description: "Bijlage bij factuur INV-1" }), pdf("scan.pdf", { description: "Factuur INV-1" })],
      [1, "named"],
    ],
    [
      "the first, when two descriptions hold the word for the invoice among others",
      "INV-1",
      [pdf("scan-1.pdf", { description: "Invoice specification" }), pdf("scan-2.pdf", { description: "Anlage zur Rechnung" })],
      [0, "first"],
    ],
    ["the only description holding the word for the invoice", "INV-1", [pdf("timesheet.pdf"), pdf("scan.pdf", { description: "Invoice PDF" })], [1, "named"]],
    ["the first of several PDFs, when none is named as the invoice", "INV-1", [pdf("timesheet.pdf"), pdf("delivery note.pdf")], [0, "first"]],
    ["a lone PDF without a description", "INV-1", [pdf("scan.pdf")], [0, "only"]],
    ["a lone PDF described as something else", "INV-1", [pdf("terms.pdf", { description: "General terms" })], [0, "only"]],
    ["a lone PDF named after the number but described as something else", "INV-1", [pdf("INV-1.pdf", { description: "Timesheet" })], [0, "only"]],
    ["a lone PDF whose description is only control characters", "INV-1", [pdf("scan.pdf", { description: "\u0007\u0007" })], [0, "only"]],
    ["a lone PDF described as the invoice", "INV-1", [pdf("scan.pdf", { description: "Factuur" })], [0, "named"]],
    ["a lone PDF described in more words as the invoice", "INV-1", [pdf("scan.pdf", { description: "Original invoice" })], [0, "named"]],
    ["a description that is the number", "INV-1", [pdf("terms.pdf"), pdf("scan.pdf", { description: "INV-1" })], [1, "named"]],
    ["a description that is the file name", "INV-1", [pdf("terms.pdf"), pdf("scan.pdf", { description: "INV-1.pdf" })], [1, "named"]],
    [
      "a description naming the invoice with a number marker",
      "INV-1",
      [pdf("terms.pdf", { description: "General terms" }), pdf("scan.pdf", { description: "Factuur nr. INV-1" })],
      [1, "named"],
    ],
    [
      "nothing that isn't a PDF with contents",
      "INV-1",
      [
        { embeddedDocument: "aGk=", filename: "INV-1.txt", id: "INV-1", mimeCode: "text/plain" },
        { filename: "INV-1.pdf", id: "INV-1", mimeCode: "application/pdf", url: "https://example.com/INV-1.pdf" },
      ],
      null,
    ],
  ])("picks %s", (_, invoiceNumber, attachments, picked) => {
    expect(pickedFrom(invoiceNumber as string, attachments as object[])).toEqual(picked as [number, PdfMatch] | null);
  });
});

// What the documents list's "Download PDF" hands over for one document

const storedDocument = (attachments: object[], type = "invoice") =>
  ({ attachmentsLocation: "db", direction: "incoming", id: "doc_1", parsed: { attachments, invoiceNumber: "INV-1" }, s3KeyPrefix: null, type }) as never;

const text = (body: string | Uint8Array) => Buffer.from(body).toString();

describe("a document's PDF download", () => {
  it("is the attached PDF, when the sender attached one", async () => {
    const file = await documentPdfDownload(
      storedDocument([{ embeddedDocument: "aGk=", filename: "INV-1.txt", mimeCode: "text/plain" }, pdf("scan.pdf")])
    );

    expect(file).toMatchObject({ contentType: "application/pdf", filename: "INV-1-doc_1.pdf" });
    expect(text(file!.body)).toBe("%PDF-");
  });

  it("is a zip of every attached PDF and nothing else, when the sender attached several", async () => {
    const file = await documentPdfDownload(
      storedDocument([
        pdf("INV-1.pdf", { embeddedDocument: Buffer.from("%PDF-invoice").toString("base64") }),
        { embeddedDocument: "aGk=", filename: "notes.txt", mimeCode: "text/plain" },
        pdf("timesheet.pdf", { embeddedDocument: Buffer.from("%PDF-timesheet").toString("base64") }),
        pdf("timesheet.pdf", { embeddedDocument: Buffer.from("%PDF-another").toString("base64") }),
      ])
    );

    expect(file).toMatchObject({ contentType: "application/zip", filename: "INV-1-doc_1.zip" });
    const zip = await JSZip.loadAsync(file!.body);
    const files = Object.keys(zip.files).sort();
    expect(files).toEqual(["INV-1.pdf", "timesheet-2.pdf", "timesheet.pdf"]);
    expect(await zip.file("INV-1.pdf")!.async("string")).toBe("%PDF-invoice");
    expect(await zip.file("timesheet-2.pdf")!.async("string")).toBe("%PDF-another");
  });

  it("is nothing, when no PDF is attached and the document can't be rendered", async () => {
    expect(await documentPdfDownload(storedDocument([pdf("linked.pdf", { embeddedDocument: undefined })], "unknown"))).toBeNull();
  });

  it("stops before reading anything, when its request has gone", async () => {
    const controller = new AbortController();
    controller.abort(new Error("gone"));

    await expect(documentPdfDownload(storedDocument([pdf("scan.pdf")]), { signal: controller.signal })).rejects.toThrow("gone");
  });
});

const named = (parsed: object | null, direction = "incoming", type = "invoice") =>
  documentDownloadName({ direction, id: "doc_1", parsed, type } as never);

describe("the name of a document's download", () => {
  it.each([
    ["the number, then the ID", "INV-2026-57437", "INV-2026-57437-doc_1"],
    ["spaces and slashes as one underscore", "2026 / 001", "2026_001-doc_1"],
    ["letters without their accents", "Facture n°12 – été", "Facture_n_12_ete-doc_1"],
    ["no characters a header or a file system could trip on", 'a"b\\c:d*e\u0007f', "a_b_c_d_e_f-doc_1"],
    ["a hyphen without the spaces around it", "2026 - 001 -- A", "2026-001-A-doc_1"],
    ["no leading or trailing punctuation", "..INV-1..", "INV-1-doc_1"],
    ["the ID alone, when nothing of the number is left", "///", "doc_1"],
    ["the ID alone, without a number", null, "doc_1"],
  ])("has %s", (_, invoiceNumber, name) => {
    expect(named({ invoiceNumber })).toBe(name as string);
  });

  it("keeps a long number short", () => {
    expect(named({ invoiceNumber: "1".repeat(300) })).toBe(`${"1".repeat(100)}-doc_1`);
  });

  it("starts with the sender of a received document", () => {
    expect(named({ buyer: { name: "Our Company" }, invoiceNumber: "RI26029216", seller: { name: "Groan" } })).toBe("Groan-RI26029216-doc_1");
  });

  it("starts with the receiver of a sent document", () => {
    expect(named({ buyer: { name: "Belfius Bank NV" }, invoiceNumber: "VF-2026-00034", seller: { name: "Our Company" } }, "outgoing")).toBe(
      "Belfius_Bank_NV-VF-2026-00034-doc_1"
    );
  });

  it("starts with the buyer, who sends a received self-billing invoice", () => {
    expect(named({ buyer: { name: "Café Groot" }, invoiceNumber: "SB-1", seller: { name: "Our Company" } }, "incoming", "selfBillingInvoice")).toBe(
      "Cafe_Groot-SB-1-doc_1"
    );
  });

  it("keeps a long party name short", () => {
    expect(named({ invoiceNumber: "INV-1", seller: { name: "A".repeat(200) } })).toBe(`${"A".repeat(60)}-INV-1-doc_1`);
  });

  it("is the party and the ID, without a number", () => {
    expect(named({ seller: { name: "Groan" } })).toBe("Groan-doc_1");
  });

  it("is the ID alone, for a document that couldn't be parsed", () => {
    expect(named(null)).toBe("doc_1");
  });
});
