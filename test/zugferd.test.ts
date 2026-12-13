import { beforeEach, describe, expect, it } from "bun:test";
import { company, send, useSendingPipeline } from "./utils/sending-pipeline";
import { invoiceDocument, creditNoteDocument } from "./e2e/documents";
process.env.JWT_SECRET ??= "test_secret";
const { buildDocumentEmailAttachments } = await import("../data/email/document-attachments");
const teams = await import("../data/teams");
const companies = await import("../data/companies");
const integration = await import("../data/integrations/auth");
const { default: generate } = await import("../api/generate-document");
const generateRequest = (body: unknown, accept = "*/*") =>
  generate.request("/c_1/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-integration", Accept: accept },
    body: JSON.stringify(body),
  });
const download = (body: object) => generateRequest({ ...body, format: "zugferd" });
const renderer = await import("../utils/tailwind-pdf");
const identifiers = await import("../data/company-identifiers");
const { ciiD22bEn16931Format: cii } = await import(
  "../utils/type-repository/document-formats/cii-d22b-en16931"
);
const fx = await import("../data/factur-x/client");
const validation = await import("../data/validation/client");
const providers = await import("../data/peppol-providers");
const recipient = await import("../data/recipient");
const capabilities = await import("../data/recipient-capabilities");
const { invoiceDocumentType } = await import("../utils/type-repository/document-types/invoice");

const { stub, sendAs4, recorded, sentEmails } = useSendingPipeline({
  transmission: () => ({ ok: true, peppolMessageId: "msg-1" }),
});
beforeEach(() => {
  stub(integration, "verifyIntegrationJwt").mockResolvedValue({ teamId: "team_1", companyId: company.id });
  stub(companies, "getCompanyById").mockResolvedValue({ ...company, teamId: "team_1" });
  stub(teams, "getExtendedTeam").mockResolvedValue({ id: "team_1", isPlayground: true });
});

const layout = {
  id: "layout",
  filename: "invoice.pdf",
  mimeCode: "application/pdf",
  embeddedDocument: "YWJj",
};
const extra = { id: "details", filename: "extra.csv", mimeCode: "text/csv", embeddedDocument: "ZGVm" };
const email = { to: ["accounts@example.org"], format: "zugferd" };
const request = {
  recipient: null,
  documentType: "invoice",
  email,
  document: invoiceDocument({ attachments: [layout, extra] }),
};
const peppol = { ...request, recipient: "0208:0598726857" };
const hybrid = Buffer.from("%PDF-hybrid");

describe("v1 document formats", () => {
  const invoice = { documentType: "invoice", document: invoiceDocument(), recipient: peppol.recipient };
  beforeEach(() => {
    stub(recipient, "isParticipantUnregistered").mockResolvedValue(false);
    stub(capabilities, "getRecipientCapabilities").mockResolvedValue(null);
  });

  it("preserves the original JSON and XML responses with or without auto", async () => {
    const initial = await generateRequest(invoice);
    expect(initial.status).toBe(200);
    const original = (await initial.json()) as { xml: string };
    expect(Object.keys(original).sort()).toEqual([
      "doctypeId",
      "documentType",
      "processId",
      "success",
      "xml",
    ]);
    expect(original.xml).toContain("urn:oasis:names:specification:ubl");
    for (const format of [undefined, "auto", "xml"]) {
      const body = { ...invoice, format };
      expect(await (await generateRequest(body, "application/json")).json()).toEqual(original);
      expect(await (await generateRequest(body, "application/xml")).text()).toBe(original.xml);
      expect((await generateRequest({ ...body, recipient: null })).status).toBe(400);
    }
    expect(await (await generateRequest({ ...invoice, format: "xml" })).text()).toBe(original.xml);
    expect((await generateRequest({ ...invoice, format: "unknown" })).status).toBe(400);
    expect(recorded).toHaveLength(0);
  });

  it("renders a plain PDF without discovery, transmission or additional PDF attachments", async () => {
    const render = stub(invoiceDocumentType, "render").mockResolvedValue(Buffer.from("%PDF-visual"));
    const lookup = stub(capabilities, "getRecipientCapabilities");
    const body = {
      documentType: "invoice",
      document: invoice.document,
      format: "pdf",
      pdfGeneration: { enabled: true, filename: "copy.pdf" },
    };
    const download = await generateRequest(body);
    expect(download.headers.get("content-type")).toContain("application/pdf");
    expect(download.headers.get("content-disposition")).toBe('attachment; filename="copy.pdf"');
    expect(await download.text()).toBe("%PDF-visual");
    expect(render).toHaveBeenCalledTimes(1);
    const json = await generateRequest({ ...body, recipient: peppol.recipient }, "application/json");
    expect(await json.json()).toEqual({
      success: true,
      file: {
        filename: "copy.pdf",
        mimeType: "application/pdf",
        content: Buffer.from("%PDF-visual").toString("base64"),
      },
    });
    expect(lookup).not.toHaveBeenCalled();
    expect(recorded).toHaveLength(0);
    expect(sendAs4).not.toHaveBeenCalled();
    expect(sentEmails).toHaveLength(0);
  });

  it("offers a safe filename for a downloaded PDF with a non-ASCII invoice number", async () => {
    stub(invoiceDocumentType, "render").mockResolvedValue(Buffer.from("%PDF-visual"));
    const result = await generateRequest({
      documentType: "invoice",
      document: invoiceDocument({ invoiceNumber: "RE-München-1" }),
      format: "pdf",
    }, "application/pdf");
    expect(result.headers.get("content-disposition")).toContain("M%C3%BCnchen-1.pdf");
  });

  it("honours explicit media exclusions even with less specific wildcards", async () => {
    const body = { ...invoice, format: "xml" };
    const json = await generateRequest(body, "application/xml;q=0, */*;q=1");
    expect(json.headers.get("content-type")).toContain("application/json");
    expect((await generateRequest(body, "application/*;q=0, */*")).status).toBe(406);
    const xml = await generateRequest(body, "application/json;q=0, application/*");
    expect(xml.headers.get("content-type")).toContain("application/xml");
  });

  it("reports PDF renderer outages as temporarily unavailable", async () => {
    stub(invoiceDocumentType, "render").mockRejectedValue(new Error("offline"));
    expect((await generateRequest({ ...invoice, format: "pdf" })).status).toBe(503);
  });

  it("rejects conflicting PDF requests before doing any work", async () => {
    for (const format of ["pdf", "zugferd"]) {
      expect((await generateRequest({ ...invoice, format, doctypeId: "other" })).status).toBe(400);
      expect((await generateRequest({ ...invoice, format }, "application/xml")).status).toBe(406);
    }
    expect((await generateRequest({ ...invoice, format: "xml" }, "application/pdf")).status).toBe(406);
    expect((await generate.request("/c_1/generate/zugferd", { method: "POST" })).status).toBe(404);
  });

  it("keeps email-only auto unchanged and accepts explicit structured XML without a doctypeId", async () => {
    for (const format of [undefined, "auto", "xml"]) {
      const response = await send({ ...request, email: { ...email, format } });
      expect(response.status).toBe(200);
    }
    expect(sentEmails[1]).toEqual(sentEmails[0]);
    expect(sentEmails[0].xmlDocument).toBeNull();
    expect(sentEmails[2].xmlDocument).toContain("urn:oasis:names:specification:ubl");
    expect(sentEmails[2].attachmentOverride).toBeUndefined();
  });

  it("renders a PDF when no PDF was supplied and stores it on the email-only document", async () => {
    const render = stub(invoiceDocumentType, "render").mockResolvedValue(Buffer.from("%PDF-visual"));
    const response = await send({ ...invoice, recipient: null, email: { ...email, format: "pdf" } });
    expect(response.status).toBe(200);
    expect(render).toHaveBeenCalledTimes(1);
    expect(sentEmails[0].attachmentOverride?.[0].mimeCode).toBe("application/pdf");
    expect(recorded[0].document.parsed.attachments).toEqual(sentEmails[0].attachmentOverride);
    expect(recorded[0].document.xml).toBeNull();
  });

  it("emails a supplied PDF and extra files without standalone XML while Peppol keeps UBL", async () => {
    const response = await send({ ...peppol, email: { ...email, format: "pdf", when: "always" } });
    expect(response.status).toBe(200);
    const files = buildDocumentEmailAttachments("invoice", {
      ...sentEmails[0],
      parsedDocument: request.document,
    });
    expect(files.map((file) => file.Name)).toEqual(["invoice.pdf", "extra.csv"]);
    expect(files[0].Content).toBe(layout.embeddedDocument);
    expect(sendAs4.mock.calls[0][0].body).toContain("urn:oasis:names:specification:ubl");
  });

  it("keeps a generated fallback PDF out of the Peppol payload", async () => {
    stub(providers, "accessPointConfirmsDeliveryOnSend").mockReturnValue(false);
    const visual = Buffer.from("%PDF-email");
    const render = stub(invoiceDocumentType, "render").mockResolvedValue(visual);
    expect((await send({ ...invoice, email: { ...email, format: "pdf" } })).status).toBe(200);
    expect(sentEmails).toHaveLength(0);
    expect(render).not.toHaveBeenCalled();
    expect(recorded[0].delivery.emailFallback).toEqual({ to: email.to, format: "pdf" });
    expect(sendAs4.mock.calls[0][0].body).not.toContain(visual.toString("base64"));
  });
});

describe("ZUGFeRD email", () => {
  beforeEach(() => {
    stub(recipient, "isParticipantUnregistered").mockResolvedValue(false);
    stub(capabilities, "getRecipientCapabilities").mockResolvedValue(null);
    stub(validation, "validateXmlDocument").mockImplementation(async (xml: string, options: any) => {
      expect(options.profile).toBe("de-zugferd-en16931");
      expect(xml).toContain("urn:cen.eu:en16931:2017");
      expect(xml).not.toContain("urn:peppol:france");
      expect(xml).not.toContain(layout.embeddedDocument);
      expect(xml).toContain(extra.embeddedDocument);
      return { result: "valid", errors: [] };
    });
  });

  it("distinguishes generation outages from invalid and unverifiable documents", async () => {
    const post = () => download({ documentType: "invoice", document: request.document });
    const fetch = stub(globalThis, "fetch");
    fetch.mockResolvedValueOnce(new Response("offline", { status: 503 }));
    expect((await post()).status).toBe(503);
    fetch.mockResolvedValueOnce(new Response("unverifiable", { status: 422 }));
    expect((await post()).status).toBe(422);
    fetch.mockRejectedValueOnce(new Error("unreachable"));
    expect((await send(request)).status).toBe(503);
    expect(sentEmails).toHaveLength(0);
  });

  it("downloads a replacement layout without a send, recording or lookup", async () => {
    const lookup = stub(capabilities, "getRecipientCapabilities");
    stub(fx, "embedZugferd").mockResolvedValueOnce(null).mockResolvedValueOnce(hybrid);
    stub(invoiceDocumentType, "render").mockResolvedValue(Buffer.from("render"));
    const response = await download({ documentType: "invoice", document: request.document });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/pdf");
    expect(response.headers.get("X-Recommand-Warning")).toContain("generated layout");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(hybrid);
    expect(lookup).not.toHaveBeenCalled();
    expect(sendAs4).not.toHaveBeenCalled();
    expect(recorded).toHaveLength(0);
    expect(sentEmails).toHaveLength(0);
  });

  it("returns JSON with the verified PDF, CII and replacement warning on request", async () => {
    stub(fx, "embedZugferd").mockResolvedValueOnce(null).mockResolvedValueOnce(hybrid);
    stub(invoiceDocumentType, "render").mockResolvedValue(Buffer.from("render"));
    const response = await generateRequest({ ...request, format: "zugferd" }, "application/json");
    const json = (await response.json()) as { file: { content: string }; xml: string; warnings: string[] };
    expect(json.file.content).toBe(hybrid.toString("base64"));
    expect(json.xml).toContain("CrossIndustryInvoice");
    expect(json.warnings[0]).toBe(response.headers.get("X-Recommand-Warning")!);
  });

  it("rejects raw XML for download", async () => {
    expect((await download({ documentType: "xml", document: "<Invoice/>" })).status).toBe(400);
  });

  it("renders a document with no layout or buyer endpoint", async () => {
    const render = stub(invoiceDocumentType, "render").mockResolvedValue(Buffer.from("render"));
    const embed = stub(fx, "embedZugferd").mockResolvedValue(hybrid);
    const buyer = { ...request.document.buyer, vatNumber: null, enterpriseNumber: null, email: null };
    const response = await download({
      documentType: "invoice",
      document: invoiceDocument({ buyer, attachments: [extra] }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Recommand-Warning")).toBeNull();
    expect(render).toHaveBeenCalledTimes(1);
    expect(embed.mock.calls[0][1]).toEqual(Buffer.from("render"));
    expect(embed.mock.calls[0][0]).not.toContain("0000:0000");
  });

  it("refuses an unverifiable replacement before either channel delivers", async () => {
    stub(fx, "embedZugferd").mockResolvedValue(null);
    stub(invoiceDocumentType, "render").mockResolvedValue(Buffer.from("render"));
    expect((await send({ ...peppol, email: { ...email, when: "always" } })).status).toBe(422);
    expect(sentEmails).toHaveLength(0);
    expect(sendAs4).not.toHaveBeenCalled();
  });

  it("sends a single hybrid and supporting files alongside a successful Peppol send", async () => {
    stub(fx, "embedZugferd").mockResolvedValue(hybrid);
    expect((await send({ ...peppol, email: { ...email, when: "always" } })).status).toBe(200);
    expect(sentEmails).toHaveLength(1);
    const files = buildDocumentEmailAttachments("invoice", {
      ...sentEmails[0],
      parsedDocument: request.document,
    });
    expect(files.map((file) => file.Name)).toEqual(["invoice.pdf", "extra.csv"]);
    expect(files[0].Content).toBe(hybrid.toString("base64"));
    expect(recorded[0].delivery.emailFallback).toBeNull();
    expect(sendAs4).toHaveBeenCalledTimes(1);
  });

  it("uses the supplied layout once and keeps supporting files", async () => {
    const embed = stub(fx, "embedZugferd").mockResolvedValue(hybrid);
    const response = await send(request);
    expect(response.status).toBe(200);
    expect(embed.mock.calls[0][1]).toEqual(Buffer.from("abc"));
    expect(recorded[0].originalPayload.content).toEqual(hybrid);
    expect(recorded[0].document.xml).toContain("CrossIndustryInvoice");
    expect(sentEmails[0]).toMatchObject({
      attachmentOverride: [{ embeddedDocument: hybrid.toString("base64") }, { filename: "extra.csv" }],
    });
    expect(sendAs4).not.toHaveBeenCalled();
  });

  it("warns when a layout is replaced", async () => {
    stub(fx, "embedZugferd").mockResolvedValueOnce(null).mockResolvedValueOnce(hybrid);
    const render = stub(invoiceDocumentType, "render").mockResolvedValue(Buffer.from("render"));
    const response = await send(request);
    expect(response.body.warnings).toHaveLength(1);
    expect(render.mock.calls[0][1]).toEqual({ format: "pdf", pdfa: true });
  });

  it("keeps Peppol independent and prepares one hybrid only after a definitive report", async () => {
    stub(providers, "accessPointConfirmsDeliveryOnSend").mockReturnValue(false);
    const embed = stub(fx, "embedZugferd").mockResolvedValue(hybrid);
    expect((await send(peppol)).status).toBe(200);
    expect(sendAs4.mock.calls[0][0].body).toContain("urn:oasis:names:specification:ubl");
    expect(sentEmails).toHaveLength(0);
    expect(embed).not.toHaveBeenCalled();
    const row = recorded[0];
    const fallback = JSON.parse(JSON.stringify(row.delivery.emailFallback));
    expect(fallback.format).toBe("zugferd");
    expect(JSON.stringify(fallback)).not.toContain(layout.embeddedDocument);
    expect(JSON.stringify(fallback)).not.toContain(extra.embeddedDocument);
    const { restoreEmailSource } = await import("../data/deliveries/email-source");
    const { prepareEmailAttachments } = await import("../utils/pipelines/sending/email-attachments");
    const parsed = await restoreEmailSource(fallback.source, JSON.parse(JSON.stringify(row.document.parsed)));
    const result = await prepareEmailAttachments({
      parsed, documentId: row.id, type: row.document.type,
      senderAddress: row.document.senderId, recipientAddress: row.document.receiverId,
    }, fallback);
    expect(embed).toHaveBeenCalledTimes(1);
    expect(embed.mock.calls[0][1]).toEqual(Buffer.from("abc"));
    expect(result.attachmentOverride?.map(a => a.embeddedDocument)).toEqual([
      hybrid.toString("base64"), extra.embeddedDocument,
    ]);
  });

  it("recovers the original supplied layout when Peppol replaced a file with the same name", async () => {
    const s3 = await import("@core/lib/s3");
    const { offloadMissingAttachments, restoreEmailSource } = await import("../data/deliveries/email-source");
    stub(providers, "accessPointConfirmsDeliveryOnSend").mockReturnValue(false);
    stub(invoiceDocumentType, "render").mockResolvedValue(Buffer.from("%PDF-Peppol"));
    const embed = stub(fx, "embedZugferd").mockResolvedValue(hybrid);
    const response = await send({ ...peppol, pdfGeneration: { enabled: true, filename: layout.filename } });
    expect(response.status).toBe(200);
    expect(embed).not.toHaveBeenCalled();
    const row = recorded[0];
    const source = row.delivery.emailFallback.source;
    const upload = stub(s3, "uploadFile").mockResolvedValue("uploaded");
    stub(s3, "isS3Enabled").mockReturnValue(true);
    await offloadMissingAttachments({
      teamId: row.teamId, companyId: company.id, id: row.id, createdAt: new Date(),
    }, source);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(source.attachmentKey).toEndWith(row.id + ".email-source.json");
    expect(JSON.stringify(source)).not.toContain(layout.embeddedDocument);
    stub(s3, "downloadTextFile").mockResolvedValue(upload.mock.calls[0][1]);
    const restored = await restoreEmailSource(source, row.document.parsed);
    expect(restored.attachments.map((a) => a.embeddedDocument)).toEqual([layout.embeddedDocument, extra.embeddedDocument]);
  });

  it("emails the hybrid when discovery confirms the buyer is not registered", async () => {
    stub(recipient, "isParticipantUnregistered").mockResolvedValue(true);
    stub(fx, "embedZugferd").mockResolvedValue(hybrid);
    expect((await send(peppol)).status).toBe(200);
    expect(sendAs4).not.toHaveBeenCalled();
    expect(sentEmails[0].attachmentOverride).toHaveLength(2);
  });

  it("never builds or stores a fallback on confirmed synchronous delivery", async () => {
    const embed = stub(fx, "embedZugferd").mockRejectedValue(new Error("Service offline"));
    expect((await send(peppol)).status).toBe(200);
    expect(recorded[0].delivery.emailFallback).toBeNull();
    expect(embed).not.toHaveBeenCalled();
    expect(sentEmails).toHaveLength(0);
  });

  it("uses the hybrid immediately for a definitive refusal", async () => {
    stub(fx, "embedZugferd").mockResolvedValue(hybrid);
    sendAs4.mockResolvedValueOnce({ ok: false });
    expect((await send(peppol)).status).toBe(200);
    expect(sentEmails).toHaveLength(1);
    expect(recorded[0].delivery.emailFallback).toBeNull();
  });

  it("does not trigger fallback on uncertain handover", async () => {
    const embed = stub(fx, "embedZugferd").mockResolvedValue(hybrid);
    sendAs4.mockResolvedValueOnce({ ok: false, outcomeUnknown: true });
    expect((await send(peppol)).status).toBe(422);
    expect(embed).not.toHaveBeenCalled();
    expect(sentEmails).toHaveLength(0);
  });
});

const layoutPath = process.env.ZUGFERD_TEST_LAYOUT;
const local =
  layoutPath &&
  process.env.FACTURX_SERVICE_URL?.startsWith("http://127.0.0.1:") &&
  process.env.VALIDATION_SERVICE_URL?.startsWith("http://127.0.0.1:");
for (const documentType of ["invoice", "creditNote"] as const) {
  it.skipIf(!local)(
    `validates, embeds and extracts a real ${documentType}`,
    async () => {
      const bytes = await Bun.file(layoutPath!).arrayBuffer();
      const document = documentType === "invoice" ? invoiceDocument() : creditNoteDocument();
      stub(identifiers, "getSendingCompanyIdentifier").mockResolvedValue({
        scheme: "9930",
        identifier: "DE123456789",
      });
      const render = stub(renderer, "renderTailwindTemplate").mockResolvedValue(Buffer.from(bytes));
      const billing = {
        ...document,
        seller: { ...document.seller, country: "DE", vatNumber: "DE123456789" },
        buyer: { ...document.buyer, country: "DE", vatNumber: "DE987654321" },
        lines: [{ ...document.lines[0], vat: { category: "S", percentage: "19" } }],
      };
      const response = await download({
        documentType,
        document: {
          ...billing,
          attachments: [{ ...layout, embeddedDocument: Buffer.from(bytes).toString("base64") }],
        },
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("X-Recommand-Warning")).toBeNull();
      expect(render).not.toHaveBeenCalled();
      const sent = await send({ documentType, recipient: null, document: billing, email });
      expect(sent.status).toBe(200);
      expect(render).toHaveBeenCalledTimes(1);
      const files = buildDocumentEmailAttachments("test", { ...sentEmails[0], parsedDocument: billing });
      expect(files).toHaveLength(1);
      const xml = recorded[0].document.xml;
      for (const pdf of [await response.arrayBuffer(), Buffer.from(files[0].Content, "base64")]) {
        const form = new FormData();
        form.append("pdf", new Blob([new Uint8Array(pdf)]), "test.pdf");
        const result = await fetch(new URL("/extract_facturx", process.env.FACTURX_SERVICE_URL), {
          method: "POST",
          body: form,
        });
        expect(await result.text()).toEqual(xml);
      }
      const parsed = cii.decode(xml, cii.supportedProcessIds[0]);
      expect(parsed.currency).toBe(document.currency);
      expect("invoiceNumber" in parsed ? parsed.invoiceNumber : parsed.creditNoteNumber).toBe(
        "invoiceNumber" in document ? document.invoiceNumber : document.creditNoteNumber,
      );
      expect(parsed.lines[0].name).toBe(document.lines[0].name);
      expect(Number(parsed.vat!.subtotals[0].vatAmount)).toBe(19);
      expect(Number(parsed.vat!.subtotals[0].taxableAmount)).toBe(100);
      expect(Number(parsed.totals!.payableAmount)).toBe(119);
      if (documentType === "creditNote") {
        if (!("creditNoteNumber" in parsed)) throw new Error("Expected a CII credit note");
        expect(parsed.invoiceReferences?.[0].id).toBe("E2E-CREDITED-INVOICE");
      }
    },
    30000,
  );
}
