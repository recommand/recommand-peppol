import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { emailPreparation } from "../data/deliveries/email-content";
import { madeEmailFiles, restoreEmailFiles, storeEmailFiles } from "../data/deliveries/email-files";
import type { Attachment } from "../utils/parsing/invoice/schemas";

const s3 = await import("@core/lib/s3");

const base64 = (text: string) => Buffer.from(text).toString("base64");
const file = (filename: string, content: string, mimeCode = "application/pdf"): Attachment => ({
  id: filename, filename, mimeCode, description: null, embeddedDocument: base64(content), url: null,
});
const document = { id: "doc_1", teamId: "team_1", companyId: "c_1", createdAt: new Date("2026-12-28T10:00:00Z") };
const key = "peppol-documents/team_1/c_1/2026/12/28/doc_1.email-files.json";
const pdf = Buffer.from("%PDF-hybrid");

let spies: { mockRestore(): void }[] = [];
const objects = new Map<string, string>();
let uploadFails = false;

beforeEach(() => {
  objects.clear();
  uploadFails = false;
  spies = [
    spyOn(s3, "isS3Enabled").mockReturnValue(true),
    spyOn(s3, "uploadFile").mockImplementation((async (name: string, content: string) => {
      if (uploadFails) throw new Error("S3 unavailable");
      objects.set(name, content);
      return name;
    }) as any),
    spyOn(s3, "downloadTextFile").mockImplementation((async (name: string) => {
      const content = objects.get(name);
      if (content === undefined) throw new Error("No such object");
      return content;
    }) as any),
  ];
});
afterEach(() => {
  for (const spy of spies) spy.mockRestore();
});

describe("the files made for an email", () => {
  it("are none when the email carries the stored document", () => {
    expect(madeEmailFiles("invoice", {})).toBeUndefined();
  });

  it("have the names the recipient saw, and keep them when sent again", () => {
    const made = madeEmailFiles("invoice", { attachmentOverride: [file("a/b.pdf", "one"), file("b.pdf", "two")] })!;
    expect(made.map((f) => f.filename)).toEqual(["b.pdf", "b-2.pdf"]);
    expect(madeEmailFiles("invoice", { attachmentOverride: made })).toEqual(made);
  });

  it("include the XML of a profile of its own, after the document's attachments", () => {
    const made = madeEmailFiles("invoice", {
      structured: { xml: "<CII/>", parsed: { invoiceNumber: "42", attachments: [file("extra.csv", "a,b", "text/csv")] } as any },
    })!;
    expect(made.map((f) => [f.mimeCode, f.embeddedDocument])).toEqual([
      ["text/csv", base64("a,b")],
      ["application/xml", base64("<CII/>")],
    ]);
  });

  it("refer to content the document already stores and put the rest in S3", async () => {
    const extra = file("extra.csv", "a,b", "text/csv");
    const own = file("own.pdf", "%PDF-own");
    const files = [file("invoice.pdf", pdf.toString()), extra, own];

    const referred = await storeEmailFiles(document, files.slice(0, 2), { attachments: [extra], originalPayload: pdf });
    expect(JSON.stringify(referred)).not.toContain("embeddedDocument");
    expect(objects.size).toBe(0);

    const kept = await storeEmailFiles(document, files, { attachments: [extra], originalPayload: pdf });
    expect(kept).toEqual({ attachments: [], attachmentKey: key });
    const stored = { attachments: [extra], originalPayload: async () => pdf };
    expect(await restoreEmailFiles(kept, stored)).toEqual(files);
    expect(await restoreEmailFiles(JSON.parse(JSON.stringify(referred)), stored)).toEqual(files.slice(0, 2));
  });

  it("stay in the database when S3 does not take them", async () => {
    uploadFails = true;
    const files = [file("invoice.pdf", pdf.toString())];
    const kept = await storeEmailFiles(document, files, { attachments: [] });
    expect(kept).toEqual({ attachments: files });
    expect(await restoreEmailFiles(kept, { attachments: [], originalPayload: async () => null })).toEqual(files);
  });

  it("are not replaced by something else when they cannot be read", async () => {
    const none = { attachments: [], originalPayload: async () => null };
    const reference = { ...file("invoice.pdf", ""), embeddedDocument: null };
    await expect(restoreEmailFiles({ attachments: [], attachmentKey: key }, none)).rejects.toMatchObject({ status: 503 });
    await expect(restoreEmailFiles({ attachments: [{ ...reference, originalPayload: true }] }, {
      ...none, originalPayload: async () => { throw new Error("S3 unavailable"); },
    })).rejects.toMatchObject({ status: 503 });
    await expect(restoreEmailFiles({ attachments: [{ ...reference, storedIndex: 0 }] }, none)).rejects.toMatchObject({ status: 422 });
  });
});

describe("what an email's files are made from", () => {
  it("is only the options and source, and nothing for an email that carries the stored document", () => {
    const source = { fields: {}, attachments: [] };
    expect(emailPreparation({ to: ["a@example.com"], subject: "Hi", documentProfile: "factur-x-en16931", filename: "x.pdf", source } as any))
      .toEqual({ documentProfile: "factur-x-en16931", filename: "x.pdf", source });
    expect(emailPreparation({ to: ["a@example.com"] } as any)).toBeUndefined();
  });
});
