import { beforeEach, describe, expect, it } from "bun:test";
import { company, send, useSendingPipeline } from "./utils/sending-pipeline";
import { frenchInvoiceDocument, invoiceDocument, creditNoteDocument } from "./e2e/documents";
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
const download = (body: object) => generateRequest({ ...body, documentProfile: "factur-x-en16931" }, "application/pdf");
const renderer = await import("../utils/tailwind-pdf");
const { TEMPLATE_NOT_USED_WARNING } = await import("../utils/parsing/send-document");
const identifiers = await import("../data/company-identifiers");
const { ciiD22bEn16931Codec: cii } = await import(
  "@peppol/utils/type-repository/document-codecs/cii/en16931"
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
const email = { to: ["accounts@example.org"], documentProfile: "factur-x-en16931" };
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

  it("verifies the exact profile and rejects conflicting selectors before lookup", async () => {
    const { default: verify } = await import("../api/recipients/verify-document.support");
    const coreTeams = await import("@core/data/teams");
    stub(coreTeams, "getTeam").mockResolvedValue({ id: "team_1" });
    stub(teams, "getTeamExtension").mockResolvedValue(null);
    const lookup = stub(recipient, "verifyDocumentSupport").mockResolvedValue({ smpUrl: "https://example.org" });
    const check = (extra: object) => verify.request("/verify-document-support", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-integration" },
      body: JSON.stringify({ peppolAddress: invoice.recipient, documentType: "invoice",
        documentProfile: "de-xrechnung-3-cii", ...extra }),
    });
    expect((await check({ processId: "unknown" })).status).toBe(400);
    expect((await check({ documentType: "selfBillingInvoice" })).status).toBe(400);
    expect(lookup).not.toHaveBeenCalled();
    expect(await (await check({})).json()).toMatchObject({ isValid: true });
    expect(lookup.mock.calls[0][0]).toMatchObject({
      documentType: expect.stringContaining("CrossIndustryInvoice"),
      processId: expect.any(String),
    });
  });

  it("verifies generic CII only under the published technical pairing", async () => {
    const { default: verify } = await import("../api/recipients/verify-document.support");
    const coreTeams = await import("@core/data/teams");
    stub(coreTeams, "getTeam").mockResolvedValue({ id: "team_1" });
    stub(teams, "getTeamExtension").mockResolvedValue(null);
    const lookup = stub(recipient, "verifyDocumentSupport").mockResolvedValue({ smpUrl: "https://example.org" });
    const check = (documentType: string, processId?: string) => verify.request("/verify-document-support", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-integration" },
      body: JSON.stringify({ peppolAddress: invoice.recipient, documentType, processId }),
    });
    const legacy = cii.peppol.docTypeId;
    const published = legacy.replace("D22B", "D16B");
    const process = "urn:fdc:peppol.eu:poacc:en16931:any";
    expect((await check(legacy)).status).toBe(400);
    expect((await check(published, cii.peppol.supportedProcessIds[0])).status).toBe(400);
    expect(lookup).not.toHaveBeenCalled();
    for (const id of [undefined, "cenbii-procid-ubl::" + process]) {
      expect(await (await check(published, id)).json()).toMatchObject({ isValid: true });
      expect(lookup.mock.calls.at(-1)?.[0]).toMatchObject({ documentType: published, processId: process });
    }
  });

  it("keeps the original XML fields and reports the actual selection", async () => {
    const initial = await generateRequest(invoice);
    expect(initial.status).toBe(200);
    const original = await initial.json() as { xml: string };
    expect(original).toMatchObject({
      format: "ubl", documentProfile: "peppol-bis-billing-3-ubl", documentType: "invoice",
      doctypeId: expect.any(String), processId: expect.any(String),
    });
    expect(original.xml).toContain("urn:oasis:names:specification:ubl");
    expect(await (await generateRequest(invoice, "application/xml")).text()).toBe(original.xml);
    expect((await generateRequest({ ...invoice, recipient: null })).status).toBe(400);
    expect(recorded).toHaveLength(0);
  });

  it("selects named XML independently of recipient discovery", async () => {
    const lookup = stub(capabilities, "getRecipientCapabilities");
    const body = { ...invoice, documentProfile: "en16931-cii" };
    const generated = await generateRequest(body);
    expect(await generated.json()).toMatchObject({ format: "cii", documentProfile: body.documentProfile });
    expect(await (await generateRequest(body, "application/xml")).text()).toContain("CrossIndustryInvoice");
    expect(lookup).not.toHaveBeenCalled();
    expect((await generateRequest({ ...body, processId: "unknown" })).status).toBe(400);
    expect((await generateRequest({ ...body, doctypeId: "unknown" })).status).toBe(400);
    expect((await generateRequest({ ...body, documentProfile: "fr-factur-x-en16931" })).status).toBe(400);
  });

  it("rejects unpublished shortcuts and root format on send", async () => {
    const { sendDocumentSchema } = await import("../utils/parsing/send-document");
    for (const format of ["auto", "xml", "zugferd", "ubl", "cii", "unknown"]) {
      expect((await generateRequest({ ...invoice, format })).status).toBe(400);
      expect(sendDocumentSchema.safeParse({ ...invoice, email: { to: email.to, format } }).success).toBe(false);
    }
    expect(sendDocumentSchema.safeParse({ ...invoice, format: "pdf" }).success).toBe(false);
    const conflict = await generateRequest({ ...invoice, format: "pdf", documentProfile: "factur-x-en16931" });
    expect(conflict.status).toBe(400);
    expect(await conflict.json()).toMatchObject({ errors: { format: expect.any(Array) } });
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
    const download = await generateRequest(body, "application/pdf");
    expect(download.headers.get("content-type")).toContain("application/pdf");
    expect(download.headers.get("content-disposition")).toBe('attachment; filename="copy.pdf"');
    expect(await download.text()).toBe("%PDF-visual");
    expect(render).toHaveBeenCalledTimes(1);
    const json = await generateRequest({ ...body, recipient: peppol.recipient });
    expect(await json.json()).toEqual({
      success: true,
      documentType: "invoice", format: "pdf", documentProfile: null,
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

  it("keeps the legacy JSON response for unrecognised Accept values without output selectors", async () => {
    const response = await generateRequest(invoice, "text/xml");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ xml: expect.any(String) });
    expect((await generateRequest({ ...invoice, documentProfile: "en16931-cii" }, "text/xml")).status).toBe(406);
  });

  it("respects the first requested representation when quality and specificity tie", async () => {
    const xml = await generateRequest(invoice, "application/xml, application/json");
    expect(xml.headers.get("content-type")).toContain("application/xml");
    const json = await generateRequest(invoice, "application/json, application/xml");
    expect(json.headers.get("content-type")).toContain("application/json");
  });

  it("honours explicit media exclusions even with less specific wildcards", async () => {
    const body = invoice;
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
    for (const selector of [{ format: "pdf" }, { documentProfile: "factur-x-en16931" }]) {
      expect((await generateRequest({ ...invoice, ...selector, doctypeId: "other" })).status).toBe(400);
      expect((await generateRequest({ ...invoice, ...selector }, "application/xml")).status).toBe(406);
    }
    expect((await generateRequest(invoice, "application/pdf")).status).toBe(406);
    expect((await generate.request("/c_1/generate/zugferd", { method: "POST" })).status).toBe(404);
  });

  it("preserves email-only defaults and supports named XML without technical IDs", async () => {
    expect((await send({ ...request, email: { to: email.to } })).status).toBe(200);
    expect(sentEmails[0].xmlDocument).toBeNull();
    expect((await send({ ...request, email: { to: email.to, documentProfile: "en16931-cii" } })).status).toBe(200);
    expect(sentEmails[1].xmlDocument).toContain("CrossIndustryInvoice");
    expect(sentEmails[1].attachmentOverride).toBeUndefined();
  });

  it("supports a different XML profile per channel for copies and confirmed fallback", async () => {
    for (const when of ["always", "on_peppol_failure"]) {
      if (when === "on_peppol_failure") sendAs4.mockResolvedValueOnce({ ok: false });
      const response = await send({ ...invoice, documentProfile: "peppol-bis-billing-3-ubl",
        email: { to: email.to, documentProfile: "en16931-cii", when } });
      expect(response.status).toBe(200);
      expect(sendAs4.mock.calls.at(-1)![0].body).toContain("urn:oasis:names:specification:ubl");
      expect(sentEmails.at(-1)?.xmlDocument).toContain("CrossIndustryInvoice");
    }
  });

  it("retains the independent email profile while waiting for a delivery report", async () => {
    stub(providers, "accessPointConfirmsDeliveryOnSend").mockReturnValue(false);
    const response = await send({ ...invoice, email: { to: email.to, documentProfile: "en16931-cii" } });
    expect(response.status).toBe(200);
    expect(sentEmails).toHaveLength(0);
    const row = recorded[0];
    const fallback = JSON.parse(JSON.stringify(row.delivery.emailFallback));
    expect(fallback.documentProfile).toBe("en16931-cii");
    const { restoreEmailSource } = await import("../data/deliveries/email-source");
    const { prepareEmailAttachments } = await import("../utils/pipelines/sending/email-attachments");
    const parsed = await restoreEmailSource(fallback.source, JSON.parse(JSON.stringify(row.document.parsed)));
    const result = await prepareEmailAttachments({
      parsed, documentId: row.id, type: row.document.type, language: "en",
      senderAddress: row.document.senderId, recipientAddress: row.document.receiverId,
    }, fallback);
    expect(result.structured?.xml).toContain("CrossIndustryInvoice");
  });

  it("falls back immediately when the access point cannot report a later outcome", async () => {
    sendAs4.mockResolvedValueOnce({ ok: false, outcomeUnknown: true, sendingException: { category: "transport" } });
    const result = await send({ ...invoice, email: { to: email.to } });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ sentOverPeppol: false, sentOverEmail: true });
    expect(sentEmails).toHaveLength(1);
    expect(recorded[0].delivery.emailFallback).toBeNull();
    expect(recorded[0].delivery.peppolFailure.category).toBe("transport");
  });

  it("does not queue an unmatchable fallback without a transaction or envelope", async () => {
    stub(providers, "accessPointConfirmsDeliveryOnSend").mockReturnValue(false);
    sendAs4.mockResolvedValueOnce({ ok: false, outcomeUnknown: true });
    const result = await send({ ...invoice, email: { to: email.to } });
    expect(result.status).toBe(200);
    expect(sentEmails).toHaveLength(1);
    expect(recorded[0].delivery.emailFallback).toBeNull();
  });

  it("does not fall back on uncertain handover of a named Peppol profile", async () => {
    stub(providers, "accessPointConfirmsDeliveryOnSend").mockReturnValue(false);
    sendAs4.mockResolvedValueOnce({ ok: false, outcomeUnknown: true, sbdhInstanceIdentifier: "env-lost" });
    const response = await send({ ...invoice, documentProfile: "peppol-bis-billing-3-ubl", email: { to: email.to } });
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ outcomeUnknown: true, id: recorded[0].id });
    expect(recorded[0].delivery.emailFallback.to).toEqual(email.to);
    expect(sentEmails).toHaveLength(0);
  });

  it("does not record a pending handover without a fallback address", async () => {
    stub(providers, "accessPointConfirmsDeliveryOnSend").mockReturnValue(false);
    sendAs4.mockResolvedValueOnce({ ok: false, outcomeUnknown: true, sbdhInstanceIdentifier: "env-lost" });
    const result = await send({ ...invoice, email: { to: [] } });
    expect(result.status).toBe(422);
    expect(result.body.outcomeUnknown).toBe(true);
    expect(recorded).toHaveLength(0);
    expect(sentEmails).toHaveLength(0);
  });

  it("waits for confirmation on a timeout even when both selectors are omitted", async () => {
    stub(providers, "accessPointConfirmsDeliveryOnSend").mockReturnValue(false);
    sendAs4.mockResolvedValueOnce({ ok: false, outcomeUnknown: true, sbdhInstanceIdentifier: "env-lost" });
    const result = await send({ ...invoice, email: { to: email.to } });
    expect(result.status).toBe(422);
    expect(recorded[0].delivery.emailFallback).toEqual({ to: email.to });
    expect(sentEmails).toHaveLength(0);
  });

  it("keeps the selected Peppol route when process metadata is unavailable", async () => {
    stub(capabilities, "getRecipientCapabilities").mockResolvedValue({
      supportsDocType: () => true, getProcessIds: async () => null,
    });
    const output = await send({ ...invoice, documentProfile: "peppol-bis-billing-3-ubl", email: { to: email.to } });
    expect(output.status).toBe(200);
    expect(sendAs4).toHaveBeenCalledTimes(1);
    expect(sentEmails).toHaveLength(0);
  });

  it("requires the exact Peppol pair even with an explicit process", async () => {
    const processId = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";
    stub(capabilities, "getRecipientCapabilities").mockResolvedValue({
      supportsDocType: () => true, getProcessIds: async () => ["different"],
    });
    expect((await send({ ...invoice, documentProfile: "peppol-bis-billing-3-ubl", processId })).status).toBe(422);
    expect(sendAs4).not.toHaveBeenCalled();
  });

  it("rejects invalid channel combinations before dispatch", async () => {
    const profile = { documentProfile: "peppol-bis-billing-3-ubl" };
    for (const body of [
      { ...invoice, ...profile, doctypeId: "other" },
      { ...invoice, ...profile, processId: "other" },
      { ...request, ...profile },
      { ...request, recipient: " ", ...profile },
      { ...request, processId: "other" },
      { ...request, email: { ...email, to: [] } },
      { ...request, email: { ...email, format: "pdf" } },
      { ...invoice, documentType: "xml", document: "<Invoice/>", email },
      { ...invoice, documentProfile: "peppol-bis-self-billing-3" },
    ]) expect((await send(body)).status).toBe(400);
    expect(sendAs4).not.toHaveBeenCalled();
    expect(sentEmails).toHaveLength(0);
  });

  it("renders a PDF when no PDF was supplied and stores it on the email-only document", async () => {
    const render = stub(invoiceDocumentType, "render").mockResolvedValue(Buffer.from("%PDF-visual"));
    const response = await send({ ...invoice, recipient: null, email: { to: email.to, format: "pdf" } });
    expect(response.status).toBe(200);
    expect(render).toHaveBeenCalledTimes(1);
    expect(sentEmails[0].attachmentOverride?.[0].mimeCode).toBe("application/pdf");
    expect(recorded[0].document.parsed.attachments).toEqual(sentEmails[0].attachmentOverride);
    expect(recorded[0].document.xml).toBeNull();
  });

  it("renders a visual invoice alongside supporting PDFs without replacing them", async () => {
    const visual = Buffer.from("%PDF-invoice");
    stub(invoiceDocumentType, "render").mockResolvedValue(visual);
    const response = await send({ ...peppol, pdfGeneration: { enabled: false, filename: layout.filename }, email: { to: email.to, format: "pdf", when: "always" } });
    expect(response.status).toBe(200);
    const files = buildDocumentEmailAttachments("invoice", {
      ...sentEmails[0],
      parsedDocument: request.document,
    });
    expect(files.map((file) => file.Name)).toEqual(["invoice-1.pdf", "invoice.pdf", "extra.csv"]);
    expect(files[0].Content).toBe(visual.toString("base64"));
    expect(files[1].Content).toBe(layout.embeddedDocument);
    expect(sendAs4.mock.calls[0][0].body).toContain("urn:oasis:names:specification:ubl");
  });

  it("keeps attachment-only French email requests working without output selectors", async () => {
    const result = await send({ ...request, document: { ...frenchInvoiceDocument(), attachments: [layout] }, email: { to: email.to } });
    expect(result.status).toBe(200);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].xmlDocument).toBeNull();
  });

  it("refuses regulated French email-only documents before rendering any output", async () => {
    const render = stub(invoiceDocumentType, "render");
    const embed = stub(fx, "embedFacturX");
    for (const output of [{ documentProfile: "factur-x-en16931" }, { documentProfile: "en16931-cii" }, { format: "pdf" }]) {
      const result = await send({ ...request, document: frenchInvoiceDocument(), email: { to: email.to, ...output } });
      expect(result.status).toBe(400);
      expect(JSON.stringify(result.body.errors)).toContain("French regulated");
    }
    expect(sentEmails).toHaveLength(0);
    expect(render).not.toHaveBeenCalled();
    expect(embed).not.toHaveBeenCalled();
  });

  it("includes the generated PDF in an independent XML copy and delayed fallback", async () => {
    const pdf = Buffer.from("%PDF-retained");
    const render = stub(invoiceDocumentType, "render").mockResolvedValue(pdf);
    stub(providers, "accessPointConfirmsDeliveryOnSend").mockReturnValue(false);
    const input = { ...invoice, pdfGeneration: { enabled: true }, email: { to: email.to, documentProfile: "en16931-cii" } };
    expect((await send({ ...input, email: { ...input.email, when: "always" } })).status).toBe(200);
    expect(sentEmails[0].xmlDocument).toContain(pdf.toString("base64"));
    expect((await send(input)).status).toBe(200);
    const { restoreEmailSource } = await import("../data/deliveries/email-source");
    const row = recorded[1];
    const restored = await restoreEmailSource(row.delivery.emailFallback.source, row.document.parsed);
    expect(restored.attachments[0].embeddedDocument).toBe(pdf.toString("base64"));
    expect((await send({ ...input, email: { to: email.to, format: "pdf", when: "always" } })).status).toBe(200);
    expect(sentEmails[1].attachmentOverride).toHaveLength(1);
    expect(render).toHaveBeenCalledTimes(3);
  });

  it("keeps a generated fallback PDF out of the Peppol payload", async () => {
    stub(providers, "accessPointConfirmsDeliveryOnSend").mockReturnValue(false);
    const visual = Buffer.from("%PDF-email");
    const render = stub(invoiceDocumentType, "render").mockResolvedValue(visual);
    expect((await send({ ...invoice, email: { to: email.to, format: "pdf" } })).status).toBe(200);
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
    stub(fx, "embedFacturX").mockResolvedValueOnce(null).mockResolvedValueOnce(hybrid);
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
    stub(fx, "embedFacturX").mockResolvedValueOnce(null).mockResolvedValueOnce(hybrid);
    stub(invoiceDocumentType, "render").mockResolvedValue(Buffer.from("render"));
    const response = await generateRequest({ ...request, documentProfile: "factur-x-en16931" });
    const json = (await response.json()) as { file: { content: string }; xml: string; warnings: string[] };
    expect(json).toMatchObject({ documentType: "invoice", documentProfile: "factur-x-en16931", format: "pdf" });
    expect(json.file.content).toBe(hybrid.toString("base64"));
    expect(json.xml).toContain("CrossIndustryInvoice");
    expect(json.warnings[0]).toBe(response.headers.get("X-Recommand-Warning")!);
  });

  it("rejects raw XML for download", async () => {
    expect((await download({ documentType: "xml", document: "<Invoice/>" })).status).toBe(400);
  });

  it("renders a document with no layout or buyer endpoint", async () => {
    const render = stub(invoiceDocumentType, "render").mockResolvedValue(Buffer.from("render"));
    const embed = stub(fx, "embedFacturX").mockResolvedValue(hybrid);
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

  it("checks hybrid fallback data before attempting Peppol", async () => {
    stub(validation, "validateXmlDocument").mockResolvedValue({ result: "invalid", errors: [] });
    expect((await send(peppol)).status).toBe(400);
    expect(sendAs4).not.toHaveBeenCalled();
    expect(sentEmails).toHaveLength(0);
  });

  it("refuses an unverifiable replacement before either channel delivers", async () => {
    stub(fx, "embedFacturX").mockResolvedValue(null);
    stub(invoiceDocumentType, "render").mockResolvedValue(Buffer.from("render"));
    expect((await send({ ...peppol, email: { ...email, when: "always" } })).status).toBe(422);
    expect(sentEmails).toHaveLength(0);
    expect(sendAs4).not.toHaveBeenCalled();
  });

  it("sends a single hybrid and supporting files alongside a successful Peppol send", async () => {
    stub(fx, "embedFacturX").mockResolvedValue(hybrid);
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
    const embed = stub(fx, "embedFacturX").mockResolvedValue(hybrid);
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
    stub(fx, "embedFacturX").mockResolvedValueOnce(null).mockResolvedValueOnce(hybrid);
    const render = stub(invoiceDocumentType, "render").mockResolvedValue(Buffer.from("render"));
    const response = await send(request);
    expect(response.body.warnings).toHaveLength(1);
    expect(render.mock.calls[0][1]).toEqual({ format: "pdf" });
  });

  describe("with a custom template", () => {
    const template = "<h1>{{documentNumber}}</h1>";
    const pdfGeneration = { enabled: true, template };
    const own = Buffer.from("%PDF-own-layout");
    const document = invoiceDocument({ attachments: [extra] });
    const onlyEmail = { ...request, document, pdfGeneration };
    const withFallback = { ...peppol, document, pdfGeneration };
    const renderOwn = () => stub(renderer, "renderTailwindTemplate").mockResolvedValue(own);

    for (const [documentType, content] of [["invoice", document], ["creditNote", creditNoteDocument({ attachments: [extra] })]] as const) {
      it(`gives a generated ${documentType} file that layout`, async () => {
        const render = renderOwn();
        const embed = stub(fx, "embedFacturX").mockResolvedValue(hybrid);
        const body = { documentType, document: content, recipient: peppol.recipient };
        const response = await download({ ...body, pdfGeneration });
        expect(response.status).toBe(200);
        expect(response.headers.get("X-Recommand-Warning")).toBeNull();
        expect(render.mock.lastCall![0]).toBe(template);
        expect(render.mock.lastCall![2]).toMatchObject({ strict: true });
        expect(embed.mock.lastCall![1]).toEqual(own);
        const xml = embed.mock.lastCall![0];
        expect((await download(body)).status).toBe(200);
        expect(render.mock.lastCall![0]).not.toBe(template);
        expect(embed.mock.lastCall![0]).toBe(xml);
      });
    }

    it("emails that layout and keeps the PDF with the document, not the template", async () => {
      renderOwn();
      const embed = stub(fx, "embedFacturX").mockResolvedValue(hybrid);
      const response = await send(onlyEmail);
      expect(response.status).toBe(200);
      expect(response.body.warnings).toBeUndefined();
      expect(embed.mock.calls[0][1]).toEqual(own);
      expect(sentEmails[0].attachmentOverride!.map((a) => a.embeddedDocument)).toEqual([
        hybrid.toString("base64"), extra.embeddedDocument,
      ]);
      const { parsed, generatedPdfAttachment, xml } = recorded[0].document;
      expect(parsed.attachments[generatedPdfAttachment].embeddedDocument).toBe(own.toString("base64"));
      expect(xml).not.toContain(own.toString("base64"));
      expect(JSON.stringify(recorded[0])).not.toContain(template);
    });

    it("uses a PDF the sender supplied instead, and says so", async () => {
      const render = renderOwn();
      const embed = stub(fx, "embedFacturX").mockResolvedValue(hybrid);
      const response = await send({ ...request, pdfGeneration });
      expect(response.body.warnings).toEqual([TEMPLATE_NOT_USED_WARNING]);
      expect(render).not.toHaveBeenCalled();
      expect(embed.mock.calls[0][1]).toEqual(Buffer.from("abc"));
    });

    it("replaces an unusable supplied PDF by the template, not by the built-in layout", async () => {
      const render = renderOwn();
      stub(fx, "embedFacturX").mockResolvedValueOnce(null).mockResolvedValueOnce(hybrid);
      const response = await send({ ...request, pdfGeneration });
      expect(response.body.warnings).toEqual([expect.stringContaining("supplied PDF could not be used")]);
      expect(render).toHaveBeenCalledTimes(1);
      expect(render.mock.calls[0][0]).toBe(template);
    });

    for (const [channel, body] of Object.entries({
      "email only": onlyEmail,
      "an email copy": { ...withFallback, email: { ...email, when: "always" } },
      "an email in case Peppol fails": withFallback,
    })) {
      it(`refuses a template that can't become PDF/A-3 before sending anything, for ${channel}`, async () => {
        const render = renderOwn();
        stub(fx, "embedFacturX").mockResolvedValue(null);
        const response = await send(body);
        expect(response.status).toBe(400);
        expect(response.body.errors["pdfGeneration.template"][0]).toContain("PDF/A-3");
        expect(render.mock.calls.every(([html]) => html === template)).toBe(true);
        expect(sendAs4).not.toHaveBeenCalled();
        expect(sentEmails).toHaveLength(0);
        expect(recorded).toHaveLength(0);
      });
    }

    it("keeps the PDF, not the template, for an email that goes out after the send", async () => {
      stub(providers, "accessPointConfirmsDeliveryOnSend").mockReturnValue(false);
      const render = renderOwn();
      const embed = stub(fx, "embedFacturX").mockResolvedValue(hybrid);
      expect((await send(withFallback)).status).toBe(200);
      expect(sendAs4).toHaveBeenCalledTimes(1);
      expect(sentEmails).toHaveLength(0);
      const row = recorded[0];
      const fallback = JSON.parse(JSON.stringify(row.delivery.emailFallback));
      expect(JSON.stringify(fallback)).not.toContain(template);

      const { restoreEmailSource } = await import("../data/deliveries/email-source");
      const { prepareEmailAttachments } = await import("../utils/pipelines/sending/email-attachments");
      const later = async () => prepareEmailAttachments({
        parsed: await restoreEmailSource(fallback.source, JSON.parse(JSON.stringify(row.document.parsed))),
        documentId: row.id, type: row.document.type, language: "en",
        senderAddress: row.document.senderId, recipientAddress: row.document.receiverId,
      }, fallback);
      render.mockClear();
      embed.mockClear();
      const result = await later();
      expect(embed.mock.calls[0][1]).toEqual(own);
      expect(result.hybrid!.warnings).toEqual([]);
      expect(result.attachmentOverride?.map((a) => a.embeddedDocument)).toEqual([
        hybrid.toString("base64"), extra.embeddedDocument,
      ]);

      embed.mockResolvedValue(null);
      await expect(later()).rejects.toThrow("PDF/A-3");
      expect(render).not.toHaveBeenCalled();
    });
  });

  it("keeps Peppol independent and prepares one hybrid only after a definitive report", async () => {
    stub(providers, "accessPointConfirmsDeliveryOnSend").mockReturnValue(false);
    const embed = stub(fx, "embedFacturX").mockResolvedValue(hybrid);
    expect((await send(peppol)).status).toBe(200);
    expect(sendAs4.mock.calls[0][0].body).toContain("urn:oasis:names:specification:ubl");
    expect(sentEmails).toHaveLength(0);
    expect(embed).not.toHaveBeenCalled();
    const row = recorded[0];
    const fallback = JSON.parse(JSON.stringify(row.delivery.emailFallback));
    expect(fallback.documentProfile).toBe("factur-x-en16931");
    expect(JSON.stringify(fallback)).not.toContain(layout.embeddedDocument);
    expect(JSON.stringify(fallback)).not.toContain(extra.embeddedDocument);
    const { restoreEmailSource } = await import("../data/deliveries/email-source");
    const { prepareEmailAttachments } = await import("../utils/pipelines/sending/email-attachments");
    const parsed = await restoreEmailSource(fallback.source, JSON.parse(JSON.stringify(row.document.parsed)));
    const result = await prepareEmailAttachments({
      parsed, documentId: row.id, type: row.document.type, language: "en",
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
    const embed = stub(fx, "embedFacturX").mockResolvedValue(hybrid);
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
    stub(fx, "embedFacturX").mockResolvedValue(hybrid);
    expect((await send(peppol)).status).toBe(200);
    expect(sendAs4).not.toHaveBeenCalled();
    expect(sentEmails[0].attachmentOverride).toHaveLength(2);
  });

  it("never builds or stores a fallback on confirmed synchronous delivery", async () => {
    const embed = stub(fx, "embedFacturX").mockRejectedValue(new Error("Service offline"));
    expect((await send(peppol)).status).toBe(200);
    expect(recorded[0].delivery.emailFallback).toBeNull();
    expect(embed).not.toHaveBeenCalled();
    expect(sentEmails).toHaveLength(0);
  });

  it("uses the hybrid immediately for a definitive refusal", async () => {
    stub(fx, "embedFacturX").mockResolvedValue(hybrid);
    sendAs4.mockResolvedValueOnce({ ok: false });
    expect((await send(peppol)).status).toBe(200);
    expect(sentEmails).toHaveLength(1);
    expect(recorded[0].delivery.emailFallback).toBeNull();
  });

  for (const status of [422, 503]) {
    it(`keeps an uncertain Peppol outcome when PDF generation returns ${status}`, async () => {
      sendAs4.mockResolvedValueOnce({ ok: false, outcomeUnknown: true });
      stub(globalThis, "fetch").mockResolvedValueOnce(new Response("unavailable", { status }));
      const response = await send(peppol);
      expect(response.status).toBe(422);
      expect(response.body.outcomeUnknown).toBe(true);
      expect(sentEmails).toHaveLength(0);
    });
  }

  it("does not trigger fallback on uncertain handover", async () => {
    stub(providers, "accessPointConfirmsDeliveryOnSend").mockReturnValue(false);
    const embed = stub(fx, "embedFacturX").mockResolvedValue(hybrid);
    sendAs4.mockResolvedValueOnce({ ok: false, outcomeUnknown: true, sbdhInstanceIdentifier: "env-lost" });
    expect((await send(peppol)).status).toBe(422);
    expect(recorded[0].delivery.emailFallback.documentProfile).toBe("factur-x-en16931");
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
      const { default: parse } = await import("@peppol/api/parse-document");
      for (const pdf of [await response.arrayBuffer(), Buffer.from(files[0].Content, "base64")]) {
        const form = new FormData();
        form.append("pdf", new Blob([new Uint8Array(pdf)]), "test.pdf");
        const result = await fetch(new URL("/extract_facturx", process.env.FACTURX_SERVICE_URL), {
          method: "POST",
          body: form,
        });
        expect(await result.text()).toEqual(xml);
        const upload = new FormData();
        upload.append("file", new Blob([new Uint8Array(pdf)]), "test.pdf");
        const parsed = await parse.request("/c_1/parse", {
          method: "POST",
          headers: { Authorization: "Bearer test-integration" },
          body: upload,
        });
        expect(parsed.status).toBe(200);
        expect(await parsed.json()).toMatchObject({
          documentType,
          documentProfile: "factur-x-en16931",
          format: "pdf",
          validation: { result: "valid" },
        });
      }
      const parsed = cii.decode(xml);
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
