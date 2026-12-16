import { describe, expect, it } from "bun:test";
import type { PdfMatch } from "@peppol/utils/document-files";
import { invoicePdfAttachment } from "@peppol/utils/document-files";

// Which attached PDF the `pdf` download serves as the invoice or credit note, and how it was picked

const pdf = (filename: string, more: { description?: string; id?: string } = {}) => ({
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
