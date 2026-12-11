import { describe, expect, it } from "bun:test";
import { invoicePdfAttachment } from "@peppol/utils/document-files";

// Which attached PDF the `pdf` download serves as the invoice or credit note, if any

const pdf = (filename: string, more: { description?: string; id?: string } = {}) => ({
  embeddedDocument: "JVBERi0=",
  filename,
  id: filename,
  mimeCode: "application/pdf",
  ...more,
});

const pickedFrom = (invoiceNumber: string, attachments: object[]) =>
  invoicePdfAttachment({ parsed: { invoiceNumber }, type: "invoice" } as never, attachments as never)?.index ?? null;

describe("the attached PDF that is the invoice", () => {
  it.each([
    ["a file name that is the number, over one that only holds it", "INV-1", [pdf("Timesheet INV-1.pdf"), pdf("INV-1.pdf")], 1],
    ["a reference ID that is the number", "INV-1", [pdf("terms.pdf"), pdf("scan.pdf", { id: "INV-1" })], 1],
    ["no reference ID, when two have the number", "INV-1", [pdf("scan-1.pdf", { id: "INV-1" }), pdf("scan-2.pdf", { id: "INV-1" })], null],
    [
      "no PDF described as something else, though its reference ID is the number",
      "INV-1",
      [pdf("terms.pdf", { description: "General terms", id: "INV-1" }), pdf("scan.pdf")],
      null,
    ],
    [
      "the invoice, when every attachment has the number as its reference ID",
      "INV-1",
      [pdf("terms.pdf", { description: "General terms", id: "INV-1" }), pdf("invoice.pdf", { id: "INV-1" })],
      1,
    ],
    ["a description naming the invoice, over a file name holding the number", "INV-5", [pdf("INV-5 timesheet.pdf"), pdf("scan.pdf", { description: "Invoice INV-5" })], 1],
    ["a description naming the credit note in another language", "CN-5", [pdf("terms.pdf", { description: "General terms" }), pdf("scan.pdf", { description: "Creditnota" })], 1],
    ["a file name naming the invoice, over one holding the number", "1", [pdf("bijlage 1.pdf"), pdf("factuur.pdf")], 1],
    ["the only file name holding the number", "INV-5", [pdf("INV-5 timesheet.pdf"), pdf("terms.pdf", { description: "General terms" })], 0],
    ["no file name, when two hold the number", "INV-5", [pdf("INV-5 timesheet.pdf"), pdf("INV-5 delivery note.pdf")], null],
    ["no file name holding the number only as part of a longer one", "INV-1", [pdf("INV-10.pdf"), pdf("terms.pdf")], null],
    ["a lone PDF without a description", "INV-1", [pdf("scan.pdf")], 0],
    ["no lone PDF described as something else", "INV-1", [pdf("terms.pdf", { description: "General terms" })], null],
    ["a lone PDF described as the invoice", "INV-1", [pdf("scan.pdf", { description: "Factuur" })], 0],
    ["a description that is the number", "INV-1", [pdf("terms.pdf"), pdf("scan.pdf", { description: "INV-1" })], 1],
    ["a description that is the file name", "INV-1", [pdf("scan.pdf", { description: "INV-1.pdf" })], 0],
    [
      "a description naming the invoice with a number marker",
      "INV-1",
      [pdf("terms.pdf", { description: "General terms" }), pdf("scan.pdf", { description: "Factuur nr. INV-1" })],
      1,
    ],
    ["a description holding the word for the invoice", "INV-1", [pdf("timesheet.pdf"), pdf("scan.pdf", { description: "Invoice PDF" })], 1],
    ["a lone PDF described in more words as the invoice", "INV-1", [pdf("scan.pdf", { description: "Original invoice" })], 0],
    ["no PDF named after the number but described as something else", "INV-1", [pdf("INV-1.pdf", { description: "Timesheet" })], null],
    ["a lone PDF whose description is only control characters", "INV-1", [pdf("scan.pdf", { description: "\u0007\u0007" })], 0],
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
    expect(pickedFrom(invoiceNumber as string, attachments as object[])).toBe(picked as number | null);
  });
});
