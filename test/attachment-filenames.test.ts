import { describe, expect, it, mock } from "bun:test";
import JSZip from "jszip";
import {
  createAttachmentFilenameAllocator,
  contentDisposition,
  downloadFilename,
  sanitizeAttachmentFilename,
} from "../utils/attachment-filenames";

// The sender of a document chooses its attachment file names. A package of that
// document must not contain an entry that escapes the folder it is extracted to,
// or that overwrites another entry.

mock.module("@recommand/db", () => ({ db: {} }));
const { buildDocumentsArchive } = await import("../api/documents/archive");

describe("downloadFilename", () => {
  it("uses the server filename with UTF-8 support and drops directory components", () => {
    expect(downloadFilename(contentDisposition("München №1.pdf"))).toBe("München №1.pdf");
    expect(downloadFilename(contentDisposition("../invoice.pdf"))).toBe("invoice.pdf");
    expect(downloadFilename(null)).toBeNull();
  });
});

describe("sanitizeAttachmentFilename", () => {
  it("keeps an ordinary name", () => {
    expect(sanitizeAttachmentFilename("Factuur SLOOP-103.pdf")).toBe("Factuur SLOOP-103.pdf");
  });

  it("keeps only the last path segment", () => {
    expect(sanitizeAttachmentFilename("../../etc/cron.d/job.pdf")).toBe("job.pdf");
    expect(sanitizeAttachmentFilename("..\\..\\Windows\\evil.pdf")).toBe("evil.pdf");
    expect(sanitizeAttachmentFilename("/absolute/path.pdf")).toBe("path.pdf");
    expect(sanitizeAttachmentFilename("C:\\Users\\x\\file.pdf")).toBe("file.pdf");
  });

  it("refuses names that are nothing but dots, separators or whitespace", () => {
    for (const name of ["..", ".", "../", "..\\", "  ", "/", "", "\u0000"]) {
      expect(sanitizeAttachmentFilename(name)).toBeNull();
    }
    expect(sanitizeAttachmentFilename(null)).toBeNull();
    expect(sanitizeAttachmentFilename(undefined)).toBeNull();
  });

  it("removes control and invisible formatting characters", () => {
    expect(sanitizeAttachmentFilename("in\u0000voice\r\n.pdf")).toBe("invoice.pdf");
    expect(sanitizeAttachmentFilename("invoice\u202Efdp.exe")).toBe("invoicefdp.exe");
    expect(sanitizeAttachmentFilename("a\u2028b.pdf")).toBe("ab.pdf");
  });

  it("strips leading and trailing dots and spaces", () => {
    expect(sanitizeAttachmentFilename(".bashrc")).toBe("bashrc");
    expect(sanitizeAttachmentFilename("...hidden.pdf")).toBe("hidden.pdf");
    expect(sanitizeAttachmentFilename("invoice.pdf. . ")).toBe("invoice.pdf");
  });

  it("replaces characters Windows does not allow in file names", () => {
    expect(sanitizeAttachmentFilename('a<b>c:d"e|f?g*.pdf')).toBe("a_b_c_d_e_f_g_.pdf");
  });

  it("prefixes Windows device names", () => {
    expect(sanitizeAttachmentFilename("CON")).toBe("_CON");
    expect(sanitizeAttachmentFilename("nul.pdf")).toBe("_nul.pdf");
    expect(sanitizeAttachmentFilename("com1.tar.gz")).toBe("_com1.tar.gz");
    expect(sanitizeAttachmentFilename("console.pdf")).toBe("console.pdf");
  });

  it("shortens long names and keeps the extension", () => {
    const name = sanitizeAttachmentFilename(`${"a".repeat(300)}.pdf`)!;
    expect(Array.from(name).length).toBe(150);
    expect(name.endsWith(".pdf")).toBe(true);
  });

  it("does not split a character when shortening", () => {
    const name = sanitizeAttachmentFilename(`${"😀".repeat(200)}.pdf`)!;
    expect(name).toBe(`${"😀".repeat(146)}.pdf`);
  });
});

describe("createAttachmentFilenameAllocator", () => {
  it("names an attachment without a usable name after its position and MIME code", () => {
    const next = createAttachmentFilenameAllocator([]);
    expect(next({ filename: "../", mimeCode: "application/pdf" })).toBe("attachment-1.pdf");
    expect(next({ filename: null, mimeCode: "image/jpeg" })).toBe("attachment-2.jpg");
    expect(next({ filename: "", mimeCode: "application/x-unknown" })).toBe("attachment-3");
  });

  it("never repeats a name, ignoring case", () => {
    const next = createAttachmentFilenameAllocator(["document.json", "document.xml"]);
    expect(next({ filename: "invoice.pdf" })).toBe("invoice.pdf");
    expect(next({ filename: "../invoice.pdf" })).toBe("invoice-2.pdf");
    expect(next({ filename: "INVOICE.pdf" })).toBe("INVOICE-3.pdf");
    expect(next({ filename: "invoice-2.pdf" })).toBe("invoice-2-2.pdf");
    expect(next({ filename: "Document.JSON" })).toBe("Document-2.JSON");
    expect(next({ filename: "../document.xml" })).toBe("document-2.xml");
  });
});

describe("buildDocumentsArchive", () => {
  it("writes attachments under safe, distinct names inside the document's folder", async () => {
    const pdf = Buffer.from("%PDF-1.4 test").toString("base64");
    const document = {
      id: "doc_test",
      xml: "<Invoice/>",
      xmlLocation: "db",
      attachmentsLocation: "db",
      originalPayloadLocation: "none",
      originalPayloadContainerFormat: "none",
      s3KeyPrefix: null,
      parsed: {
        attachments: [
          { id: "1", filename: "../../evil.pdf", mimeCode: "application/pdf", embeddedDocument: pdf },
          { id: "2", filename: "../document.json", mimeCode: "application/pdf", embeddedDocument: pdf },
          { id: "3", filename: "..", mimeCode: "application/pdf", embeddedDocument: pdf },
          { id: "4", filename: "evil.pdf", mimeCode: "application/pdf", embeddedDocument: pdf },
        ],
      },
    };

    const buffer = await buildDocumentsArchive([document as never], {
      outputType: "nested",
      generatePdf: "never",
    });
    const zip = await JSZip.loadAsync(buffer);
    const names = Object.keys(zip.files).filter((name) => !zip.files[name]!.dir).sort();

    expect(names).toEqual([
      "doc_test/attachment-3.pdf",
      "doc_test/document-2.json",
      "doc_test/document.json",
      "doc_test/document.xml",
      "doc_test/evil-2.pdf",
      "doc_test/evil.pdf",
    ]);

    const metadata = JSON.parse(await zip.file("doc_test/document.json")!.async("string"));
    expect(metadata.parsed.attachments.map((a: { filename: string }) => a.filename)).toEqual([
      "../../evil.pdf",
      "../document.json",
      "..",
      "evil.pdf",
    ]);
  });
});

describe("extractDocumentAttachments", () => {
  it("names email attachments safely and apart from the other files in the email", async () => {
    const { extractDocumentAttachments, documentXmlAttachmentFilename } = await import(
      "../data/email/document-attachments"
    );
    const pdf = Buffer.from("%PDF-1.4 test").toString("base64");
    const xmlFilename = documentXmlAttachmentFilename("invoice-../../SLOOP-103");

    const attachments = extractDocumentAttachments(
      {
        attachments: [
          { filename: "../../evil.pdf", mimeCode: "application/pdf", embeddedDocument: pdf },
          { filename: "../SLOOP-103.xml", mimeCode: "application/xml", embeddedDocument: pdf },
          { filename: "\u0000", mimeCode: "application/pdf", embeddedDocument: pdf },
          { filename: "external.pdf", mimeCode: "application/pdf" },
        ],
      },
      [xmlFilename, "document.json"]
    );

    expect(xmlFilename).toBe("SLOOP-103.xml");
    expect(attachments.map((attachment) => attachment.Name)).toEqual([
      "evil.pdf",
      "SLOOP-103-2.xml",
      "attachment-3.pdf",
    ]);
  });

  it("falls back to document.xml when the document number leaves nothing usable", async () => {
    const { documentXmlAttachmentFilename } = await import("../data/email/document-attachments");
    expect(documentXmlAttachmentFilename("invoice-1/..")).toBe("document.xml");
    expect(documentXmlAttachmentFilename("invoice-INV-1")).toBe("invoice-INV-1.xml");
  });
});
