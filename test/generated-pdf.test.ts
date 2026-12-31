import { describe, expect, it, spyOn } from "bun:test";
import JSZip from "jszip";
import { buildDocumentsArchive } from "@peppol/api/documents/archive";
import { buildOutgoingDocumentRow } from "@peppol/data/outgoing-document-row";
import { buildDocumentPackage, documentFile, documentPdfDownload, invoicePdfAttachment } from "@peppol/utils/document-files";
import { withoutCopyOf } from "@peppol/data/email/document-attachments";
import { attachmentIndexOfPdf, generatedPdfAttachment } from "@peppol/utils/generated-pdf";
import { renderDocumentPdf } from "@peppol/utils/stored-document-renderer";
import { BILLING_DOCUMENT_TEMPLATE } from "@peppol/templates/billing-document";
import * as renderer from "@peppol/utils/tailwind-pdf";

// The PDF generated when a document was sent is what its downloads return. Nothing here may render one:
// there is no render service, so that would fail.

const base64 = (text: string) => Buffer.from(text).toString("base64");
const GENERATED = "%PDF generated";

const attachment = (filename: string, contents: string, mimeCode = "application/pdf") => ({
  id: filename,
  filename,
  mimeCode,
  embeddedDocument: base64(contents),
});

const attachments = [
  attachment("INV-1.pdf", "%PDF of the sender"),
  attachment("terms.csv", "a,b", "text/csv"),
  attachment("mine.pdf", GENERATED),
];

const document = (more: object = {}) =>
  ({
    id: "doc_1",
    teamId: "team_1",
    type: "invoice",
    direction: "outgoing",
    language: "nl",
    generatedPdfAttachment: 2,
    parsed: { invoiceNumber: "INV-1", attachments },
    xml: "<Invoice/>",
    xmlLocation: "db",
    attachmentsLocation: "db",
    originalPayloadLocation: "none",
    originalPayloadContainerFormat: "none",
    s3KeyPrefix: null,
    ...more,
  }) as never;

const text = (contents: string | Uint8Array) => Buffer.from(contents).toString();

const zipped = async (zip: Uint8Array | Buffer) => {
  const { files } = await JSZip.loadAsync(zip);
  const entries = await Promise.all(
    Object.values(files)
      .filter(({ dir, name }) => !dir && !/document\.(json|xml)$/.test(name))
      .map(async (file) => [file.name, await file.async("string")] as const),
  );
  return Object.fromEntries(entries);
};

describe("the PDF generated when a document was sent", () => {
  it("is found among the attachments by its contents", () => {
    expect(attachmentIndexOfPdf(attachments, Buffer.from(GENERATED))).toBe(2);
    expect(attachmentIndexOfPdf(attachments, Buffer.from("%PDF other"))).toBeNull();
    expect(attachmentIndexOfPdf(null, Buffer.from(GENERATED))).toBeNull();
  });

  it("is stored with the document as a position, and as null without one", () => {
    const row = (generatedPdfAttachment?: number) =>
      buildOutgoingDocumentRow({
        id: "doc_1",
        teamId: "team_1",
        company: { id: "c_1" } as never,
        document: { type: "invoice", parsed: null, xml: null, generatedPdfAttachment } as never,
        delivery: { kind: "peppol", sentPeppol: true, emailRecipients: [], as4Response: null },
        storage: { createdAt: new Date(), s3KeyPrefix: null, originalPayloadLocation: "none", originalPayloadContainerFormat: "none" },
      }).generatedPdfAttachment;

    expect(row(0)).toBe(0);
    expect(row()).toBeNull();
  });

  it("is what a rendering as PDF returns, also when its own language is asked for", async () => {
    expect(text(await renderDocumentPdf(document()))).toBe(GENERATED);
    expect(text(await renderDocumentPdf(document(), { language: "nl" }))).toBe(GENERATED);
  });

  it("is not what the preview downloads, which is in the built-in layout", async () => {
    const render = spyOn(renderer, "renderTailwindTemplate").mockResolvedValue(Buffer.from("rendered"));
    const party = { name: "Noordhaven", country: "BE" };
    const parsed = {
      invoiceNumber: "INV-1", issueDate: "2026-12-01", currency: "EUR", seller: party, buyer: party, lines: [],
      totals: { taxExclusiveAmount: "1", taxInclusiveAmount: "1" }, vat: { totalVatAmount: "0", subtotals: [] }, attachments,
    };
    try {
      expect(text(await renderDocumentPdf(document({ parsed }), { language: "nl", builtInLayout: true }))).toBe("rendered");
      expect(render.mock.lastCall![0]).toBe(BILLING_DOCUMENT_TEMPLATE);
      expect(render.mock.lastCall![1]).toMatchObject({ language: "nl" });
    } finally {
      render.mockRestore();
    }
  });

  it("is not used for another language, or when the position holds no PDF", () => {
    expect(generatedPdfAttachment(document(), attachments as never, "fr")).toBeNull();
    expect(generatedPdfAttachment(document({ generatedPdfAttachment: null }), attachments as never)).toBeNull();
    expect(generatedPdfAttachment(document({ generatedPdfAttachment: 1 }), attachments as never)).toBeNull();
    expect(generatedPdfAttachment(document({ generatedPdfAttachment: 7 }), attachments as never)).toBeNull();
  });

  it("is the PDF download, over the sender's other PDFs", async () => {
    const download = await documentPdfDownload(document());
    expect(download).toMatchObject({ contentType: "application/pdf" });
    expect(text(download!.body)).toBe(GENERATED);
    expect(text((await documentFile(document(), "pdf"))!.body)).toBe(GENERATED);
    expect(invoicePdfAttachment(document(), attachments as never)).toMatchObject({ index: 2, match: "generated" });
  });

  it("is in a package once", async () => {
    const files = { "INV-1.pdf": "%PDF of the sender", "terms.csv": "a,b" };

    expect(await zipped(await buildDocumentPackage(document(), { generatePdf: "always" }))).toEqual({ ...files, "auto-generated.pdf": GENERATED });
    for (const generatePdf of ["never", "when_no_pdf_attachment"] as const) {
      expect(await zipped(await buildDocumentPackage(document(), { generatePdf }))).toEqual({ ...files, "mine.pdf": GENERATED });
    }
  });

  it("is in an export once", async () => {
    const archive = await buildDocumentsArchive([document()], { outputType: "nested", generatePdf: "always" });
    const names = Object.entries(await zipped(archive)).filter(([, contents]) => contents === GENERATED).map(([name]) => name);
    expect(names).toEqual([expect.stringMatching(/auto-generated\.pdf$/)]);
  });

  it("is in a notification email once", () => {
    const files = attachments.map(({ embeddedDocument, filename }) => ({ Content: embeddedDocument, ContentID: null, ContentType: "", Name: filename }));

    expect(withoutCopyOf(files, { Content: base64(GENERATED) }).map(({ Name }) => Name)).toEqual(["INV-1.pdf", "terms.csv"]);
    expect(withoutCopyOf(files, null)).toEqual(files);
  });
});
