import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { company, send, useSendingPipeline } from "./utils/sending-pipeline";
import { frenchInvoiceDocument } from "./e2e/documents";

const { facturXFranceCodec } = await import("@peppol/utils/type-repository/document-codecs/pdf/facturx-france");
const { FRANCE_REGULATED_PROCESS_ID } = await import("@peppol/utils/type-repository/peppol/france-process");
const fx = await import("../data/factur-x/client");
const renderer = await import("../utils/tailwind-pdf");
const recipient = await import("../data/recipient");
const identifiers = await import("../data/company-identifiers");
const { validateXmlDocument } = await import("../data/validation/client");

const { stub, sendAs4, recorded, validateDocument, sentEmails } = useSendingPipeline({
  transmission: () => ({ ok: true, peppolMessageId: "msg-1" }),
});
const layout = {
  id: "layout",
  filename: "customer.pdf",
  mimeCode: "application/pdf",
  embeddedDocument: Buffer.from("client layout").toString("base64"),
};
const extra = {
  ...layout,
  id: "receipt",
  filename: "receipt.pdf",
  embeddedDocument: Buffer.from("supporting PDF").toString("base64"),
};
const hybrid = Buffer.from("%PDF-hybrid");
const request = {
  recipient: "0225:341815675",
  documentType: "invoice",
  doctypeId: facturXFranceCodec.peppol.docTypeId,
  processId: FRANCE_REGULATED_PROCESS_ID,
  document: frenchInvoiceDocument({ attachments: [layout, extra] }),
};

const originalCompany = { ...company };
beforeEach(() => {
  Object.assign(company, { country: "FR", accessPointProvider: "at-shared-ap-fr" });
  stub(identifiers, "getSendingCompanyIdentifier").mockResolvedValue({ scheme: "0225", identifier: "303265045" });
  stub(recipient, "isParticipantUnregistered").mockResolvedValue(false);
});
afterEach(() => { Object.assign(company, originalCompany); });

describe("France Factur-X delivery", () => {
  it("uses the supplied layout once, even with rendering enabled, and keeps supporting files", async () => {
    const embed = stub(fx, "embedFacturX").mockResolvedValue(hybrid);
    const render = stub(renderer, "renderTailwindTemplate");
    const result = await send({ ...request, pdfGeneration: { enabled: true } });
    expect(result.status).toBe(200);
    expect(result.body.warnings).toBeUndefined();
    expect(render).not.toHaveBeenCalled();
    const xml = recorded[0].document.xml;
    expect(xml).not.toContain(layout.embeddedDocument);
    expect(xml).toContain(extra.embeddedDocument);
    expect(embed).toHaveBeenCalledTimes(1);
    expect(embed).toHaveBeenCalledWith(xml, Buffer.from("client layout"));
    expect(validateDocument).toHaveBeenCalledWith(xml, request.doctypeId);
    expect(recorded[0].originalPayload.content).toEqual(hybrid);
    const transmission = sendAs4.mock.calls[0][0];
    expect(transmission).toMatchObject({
      docTypeId: request.doctypeId,
      processId: request.processId,
      contentType: "application/pdf",
    });
    expect(await transmission.body.text()).toEqual(hybrid.toString());
  });

  it("replaces a rejected layout once and reports it even when a copy is emailed", async () => {
    const embed = stub(fx, "embedFacturX").mockResolvedValueOnce(null).mockResolvedValueOnce(hybrid);
    const render = stub(renderer, "renderTailwindTemplate").mockResolvedValue(Buffer.from("rendered"));
    const result = await send({ ...request, email: { when: "always", to: ["buyer@example.org"] } });
    expect(result.status).toBe(200);
    expect(sentEmails).toHaveLength(1);
    expect(result.body.warnings).toHaveLength(1);
    expect(recorded[0].document.parsed.attachments[0].embeddedDocument).toBe(Buffer.from("rendered").toString("base64"));
    expect(render).toHaveBeenCalledTimes(1);
    expect(render.mock.calls[0][2]).not.toMatchObject({ pdfa: true });
    expect(embed).toHaveBeenCalledTimes(2);
    expect(embed.mock.calls[1]).toEqual([recorded[0].document.xml, Buffer.from("rendered")]);
    expect(recorded[0].document.xml).not.toContain(layout.embeddedDocument);
    expect(recorded[0].document.xml).toContain(extra.embeddedDocument);
  });

  it("refuses an unverifiable replacement before sending or recording", async () => {
    stub(fx, "embedFacturX").mockResolvedValue(null);
    stub(renderer, "renderTailwindTemplate").mockResolvedValue(Buffer.from("failed"));
    expect((await send(request)).status).toBe(422);
    expect(sendAs4).not.toHaveBeenCalled();
    expect(recorded).toHaveLength(0);
  });

  for (const [status, expected] of [[400, 422], [413, 422], [429, 503], [500, 503]]) {
    it(`classifies hybrid service status ${status} without replacing a layout`, async () => {
      const render = stub(renderer, "renderTailwindTemplate");
      stub(globalThis, "fetch").mockResolvedValue(Response.json({ code: "invalid_layout" }, { status }));
      expect((await send(request)).status).toBe(expected);
      expect(render).not.toHaveBeenCalled();
      expect(sendAs4).not.toHaveBeenCalled();
    });
  }

  it("never substitutes a protected layout or sends a replacement", async () => {
    const render = stub(renderer, "renderTailwindTemplate");
    const fetch = stub(globalThis, "fetch").mockResolvedValue(
      Response.json({ error: "Provide an unsigned layout" }, { status: 422 }),
    );
    expect((await send(request)).status).toBe(422);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(render).not.toHaveBeenCalled();
    expect(sendAs4).not.toHaveBeenCalled();
    expect(recorded).toHaveLength(0);
  });

  it("rejects an unverified PDF from an older service without retrying the layout", async () => {
    const render = stub(renderer, "renderTailwindTemplate");
    const fetch = stub(globalThis, "fetch").mockResolvedValue(
      new Response(hybrid, { headers: { "Content-Type": "application/pdf" } }),
    );
    expect((await send(request)).status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(render).not.toHaveBeenCalled();
    expect(sendAs4).not.toHaveBeenCalled();
  });

  it("renders automatically without a supplied PDF and leaves the XML free of generated PDFs", async () => {
    const render = stub(renderer, "renderTailwindTemplate").mockResolvedValue(Buffer.from("rendered"));
    const embed = stub(fx, "embedFacturX").mockResolvedValue(hybrid);
    const result = await send({ ...request, document: frenchInvoiceDocument() });
    expect(result.status).toBe(200);
    expect(result.body.warnings).toBeUndefined();
    expect(render.mock.calls[0][2]).not.toMatchObject({ pdfa: true });
    expect(embed).toHaveBeenCalledTimes(1);
    expect(recorded[0].document.xml).not.toContain("AttachmentBinaryObject");
  });
});

const layoutPath = process.env.ZUGFERD_TEST_LAYOUT;
const local = layoutPath && process.env.FACTURX_SERVICE_URL?.startsWith("http://127.0.0.1:") &&
  process.env.VALIDATION_SERVICE_URL?.startsWith("http://127.0.0.1:");
for (const documentType of ["invoice", "creditNote"] as const) {
  it.skipIf(!local)(`verifies and extracts a French ${documentType} using the French profile`, async () => {
    const bytes = Buffer.from(await Bun.file(layoutPath!).arrayBuffer());
    const render = stub(renderer, "renderTailwindTemplate").mockResolvedValue(bytes);
    const credit = documentType === "creditNote";
    const document = frenchInvoiceDocument(credit ? {
      invoiceNumber: undefined,
      creditNoteNumber: "AV-100",
      invoiceReferences: [{ id: "INV-100", issueDate: "2026-01-10" }],
    } : { attachments: [{ ...layout, embeddedDocument: bytes.toString("base64") }] });
    const result = await send({ ...request, documentType, document });
    expect(result.status).toBe(200);
    expect(render).toHaveBeenCalledTimes(credit ? 1 : 0);
    const xml = await facturXFranceCodec.container!.unwrap(recorded[0].originalPayload.content);
    expect(xml).toEqual(recorded[0].document.xml);
    expect(xml).not.toContain("AttachmentBinaryObject");
    const validation = await validateXmlDocument(xml, { profile: "fr-facturx" });
    expect(validation.result, JSON.stringify(validation.errors)).toBe("valid");
  }, 30000);
}

it.skipIf(!local)("verifies a replacement after a malformed French layout is rejected", async () => {
  const bytes = Buffer.from(await Bun.file(layoutPath!).arrayBuffer());
  const render = stub(renderer, "renderTailwindTemplate").mockResolvedValue(bytes);
  const result = await send({ ...request, document: frenchInvoiceDocument({ attachments: [layout] }) });
  expect(result.status).toBe(200);
  expect(result.body.warnings).toHaveLength(1);
  expect(render).toHaveBeenCalledTimes(1);
  const xml = await facturXFranceCodec.container!.unwrap(recorded[0].originalPayload.content);
  expect(xml).toBe(recorded[0].document.xml);
  expect(xml).not.toContain("AttachmentBinaryObject");
}, 30000);
