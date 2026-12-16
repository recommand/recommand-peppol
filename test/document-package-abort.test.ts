import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import JSZip from "jszip";
import { buildDocumentPackage } from "@peppol/utils/document-files";

// A document package stops being built when the client that asked for it has gone, at the next step it
// takes: before loading the payloads stored in S3, while they download, and once they are in.

const realFetch = globalThis.fetch;
const environment = {
  S3FS_ACCESS_KEY_ID: "key",
  S3FS_SECRET_ACCESS_KEY: "secret",
  S3FS_ENDPOINT: "https://storage.invalid",
  S3FS_BUCKET: "bucket",
};
const previous: Record<string, string | undefined> = {};

// Its XML is stored in S3, its attachments with the document
const document = {
  id: "doc_01JQZ8X0M4T7RB6K9V2NDHW3PA",
  type: "invoice",
  parsed: { invoiceNumber: "INV-1", attachments: [] },
  xml: null,
  xmlLocation: "s3",
  attachmentsLocation: "db",
  originalPayloadLocation: "none",
  originalPayloadContainerFormat: "none",
  s3KeyPrefix: "peppol-documents/team/company/2026/01/01/doc_01JQZ8X0M4T7RB6K9V2NDHW3PA",
} as never;

const xml = "<Invoice/>";

beforeAll(() => {
  for (const [name, value] of Object.entries(environment)) {
    previous[name] = process.env[name];
    process.env[name] ??= value;
  }
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

afterAll(() => {
  for (const [name, value] of Object.entries(previous)) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
});

describe("building a document package", () => {
  it("builds it while the client is still there", async () => {
    globalThis.fetch = (async () => new Response(xml)) as unknown as typeof fetch;

    const zip = await JSZip.loadAsync(await buildDocumentPackage(document, { generatePdf: "never", signal: new AbortController().signal }));

    expect(await zip.file("document.xml")?.async("string")).toBe(xml);
  });

  it("doesn't start when the client has already gone", async () => {
    let fetched = false;
    globalThis.fetch = (async () => {
      fetched = true;
      return new Response(xml);
    }) as unknown as typeof fetch;
    const reason = new Error("the client has gone");

    await expect(buildDocumentPackage(document, { generatePdf: "always", signal: AbortSignal.abort(reason) })).rejects.toBe(reason);
    expect(fetched).toBe(false);
  });

  it("stops the download when the client leaves during it", async () => {
    const client = new AbortController();
    const reason = new Error("the client has gone");
    let downloadAborted = false;
    globalThis.fetch = (async (_url: string, init?: RequestInit) =>
      new Promise<never>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          downloadAborted = true;
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
        client.abort(reason);
      })) as unknown as typeof fetch;

    await expect(buildDocumentPackage(document, { generatePdf: "always", signal: client.signal })).rejects.toBe(reason);
    expect(downloadAborted).toBe(true);
  });

  it("stops once the payloads are in when the client left while they loaded", async () => {
    const client = new AbortController();
    const reason = new Error("the client has gone");
    globalThis.fetch = (async () => {
      client.abort(reason);
      return new Response(xml);
    }) as unknown as typeof fetch;

    await expect(buildDocumentPackage(document, { generatePdf: "always", signal: client.signal })).rejects.toBe(reason);
  });
});
