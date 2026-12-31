import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { company, send, useSendingPipeline } from "./utils/sending-pipeline";
import { frenchInvoiceDocument } from "./e2e/documents";
process.env.JWT_SECRET ??= "test_secret";

const teams = await import("../data/teams");
const companies = await import("../data/companies");
const integration = await import("../data/integrations/auth");
const { default: generate } = await import("../api/generate-document");

const { facturXFranceCodec } = await import("@peppol/utils/type-repository/document-codecs/pdf/facturx-france");
const { FRANCE_REGULATED_PROCESS_ID, FRANCE_NON_REGULATED_PROCESS_ID } = await import("@peppol/utils/type-repository/peppol/france-process");
const fx = await import("../data/factur-x/client");
const { TEMPLATE_NOT_USED_WARNING } = await import("../utils/parsing/send-document");
const renderer = await import("../utils/tailwind-pdf");
const recipient = await import("../data/recipient");
const capabilities = await import("../data/recipient-capabilities");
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

  describe("with a custom template", () => {
    const template = "<h1>{{documentNumber}}</h1>";
    const pdfGeneration = { enabled: true, template };
    const own = Buffer.from("own layout");

    it("transmits a file in that layout and keeps the PDF with the document", async () => {
      const render = stub(renderer, "renderTailwindTemplate").mockResolvedValue(own);
      const embed = stub(fx, "embedFacturX").mockResolvedValue(hybrid);
      const result = await send({ ...request, document: frenchInvoiceDocument(), pdfGeneration });
      expect(result.status).toBe(200);
      expect(result.body.warnings).toBeUndefined();
      expect(render).toHaveBeenCalledTimes(1);
      expect(render.mock.calls[0][0]).toBe(template);
      expect(embed).toHaveBeenCalledWith(recorded[0].document.xml, own);
      expect(await sendAs4.mock.calls[0][0].body.text()).toEqual(hybrid.toString());
      const { parsed, generatedPdfAttachment } = recorded[0].document;
      expect(parsed.attachments[generatedPdfAttachment].embeddedDocument).toBe(own.toString("base64"));
    });

    it("uses the supplied layout instead, and says so", async () => {
      const render = stub(renderer, "renderTailwindTemplate");
      stub(fx, "embedFacturX").mockResolvedValue(hybrid);
      const result = await send({ ...request, pdfGeneration });
      expect(result.body.warnings).toEqual([TEMPLATE_NOT_USED_WARNING]);
      expect(render).not.toHaveBeenCalled();
    });

    it("refuses one that can't become PDF/A-3 before sending or recording", async () => {
      const render = stub(renderer, "renderTailwindTemplate").mockResolvedValue(own);
      stub(fx, "embedFacturX").mockResolvedValue(null);
      const result = await send({ ...request, pdfGeneration });
      expect(result.status).toBe(400);
      expect(result.body.errors["pdfGeneration.template"][0]).toContain("PDF/A-3");
      expect(render).toHaveBeenCalledTimes(1);
      expect(sendAs4).not.toHaveBeenCalled();
      expect(recorded).toHaveLength(0);
    });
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

describe("France Factur-X generation", () => {
  const generateRequest = (body: unknown, accept = "application/json") =>
    generate.request("/c_1/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-integration", Accept: accept },
      body: JSON.stringify(body),
    });
  const { doctypeId: _doctypeId, ...selected } = request;
  const body = { ...selected, documentProfile: "fr-factur-x-en16931" };

  beforeEach(() => {
    stub(integration, "verifyIntegrationJwt").mockResolvedValue({ teamId: "team_1", companyId: company.id });
    stub(companies, "getCompanyById").mockResolvedValue({ ...company, teamId: "team_1" });
    stub(teams, "getExtendedTeam").mockResolvedValue({ id: "team_1", isPlayground: true });
  });

  it("returns the PDF that send transmits, with its XML and French process", async () => {
    const embed = stub(fx, "embedFacturX").mockResolvedValue(hybrid);
    const render = stub(renderer, "renderTailwindTemplate");
    const response = await generateRequest(body);
    expect(response.status).toBe(200);
    const json = await response.json() as any;
    expect(json).toMatchObject({
      format: "pdf",
      documentProfile: "fr-factur-x-en16931",
      documentType: "invoice",
      doctypeId: facturXFranceCodec.peppol.docTypeId,
      processId: FRANCE_REGULATED_PROCESS_ID,
      file: { filename: "customer.pdf", mimeType: "application/pdf", content: hybrid.toString("base64") },
    });
    expect(json.warnings).toBeUndefined();
    expect(render).not.toHaveBeenCalled();
    expect(embed).toHaveBeenCalledWith(json.xml, Buffer.from("client layout"));
    expect(validateDocument).toHaveBeenCalledWith(json.xml, facturXFranceCodec.peppol.docTypeId);
    expect(json.xml).not.toContain(layout.embeddedDocument);
    expect(json.xml).toContain(extra.embeddedDocument);

    const sent = await send({ ...request, processId: FRANCE_REGULATED_PROCESS_ID });
    expect(sent.status).toBe(200);
    expect(recorded[0].document.xml).toBe(json.xml);

    const pdf = await generateRequest(body, "application/pdf");
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("Content-Type")).toBe("application/pdf");
    expect(pdf.headers.get("Content-Disposition")).toContain("customer.pdf");
    expect(Buffer.from(await pdf.arrayBuffer())).toEqual(hybrid);
    expect(sendAs4).toHaveBeenCalledTimes(1);
    expect(await generateRequest(body, "application/xml")).toMatchObject({ status: 406 });
  });

  it("takes the process the recipient registered, as send does", async () => {
    stub(fx, "embedFacturX").mockResolvedValue(hybrid);
    const lookup = stub(capabilities, "getRecipientCapabilities").mockResolvedValue({
      supportsDocType: (docTypeId: string) => docTypeId === facturXFranceCodec.peppol.docTypeId,
      getProcessIds: async () => [FRANCE_NON_REGULATED_PROCESS_ID],
    });
    // A document that states no business process leaves the choice to the recipient.
    const base = request.document as any;
    const { businessProcess: _bp, ...countrySpecific } = base.countrySpecific;
    const document = { ...base, countrySpecific };
    const { processId: _processId, ...open } = body;
    const json = await (await generateRequest({ ...open, document })).json() as any;
    expect(json).toMatchObject({ format: "pdf", processId: FRANCE_NON_REGULATED_PROCESS_ID });
    expect(lookup).toHaveBeenCalledTimes(1);

    const { doctypeId: _id, processId: _process, ...profiled } = request;
    const sent = await send({ ...profiled, document, documentProfile: "fr-factur-x-en16931" });
    expect(sent.status).toBe(200);
    expect(recorded[0].document.xml).toBe(json.xml);
    expect(sendAs4.mock.calls[0][0]).toMatchObject({ processId: FRANCE_NON_REGULATED_PROCESS_ID });
    expect(lookup).toHaveBeenCalledTimes(2);

    // A named process leaves nothing to look up.
    expect((await generateRequest({ ...open, document, processId: FRANCE_REGULATED_PROCESS_ID })).status).toBe(200);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it("keeps the inner XML for a request by technical identifiers", async () => {
    const embed = stub(fx, "embedFacturX");
    const response = await generateRequest(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ format: "cii", documentProfile: null });
    expect(embed).not.toHaveBeenCalled();
  });

  it("refuses an unverifiable PDF instead of returning XML", async () => {
    stub(fx, "embedFacturX").mockResolvedValue(null);
    stub(renderer, "renderTailwindTemplate").mockResolvedValue(Buffer.from("failed"));
    expect((await generateRequest(body)).status).toBe(422);
  });

  it("is refused for a company outside the French regulated setup", async () => {
    Object.assign(company, originalCompany);
    stub(companies, "getCompanyById").mockResolvedValue({ ...company, teamId: "team_1" });
    expect((await generateRequest(body)).status).toBe(400);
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
