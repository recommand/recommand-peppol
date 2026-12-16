import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { company, useSendingPipeline } from "@peppol/test/utils/sending-pipeline";
import {
  creditNoteDocument,
  invoiceDocument,
  invoiceXmlDocument,
} from "@peppol/test/e2e/documents";
import type { DocumentProfileId } from "@peppol/utils/type-repository/document-profiles/catalogue";
import type { BillingDocumentTypeKey } from "@peppol/utils/type-repository/document-types/keys";
import { embeddedPdf } from "@peppol/test/utils/embedded-pdf";

process.env.JWT_SECRET ??= "test_secret";
const { default: api } = await import("@peppol/api/parse-document");
const { getDocumentCodecForProfile } = await import(
  "@peppol/utils/type-repository/document-profiles"
);
const { detectDocumentCodec } = await import(
  "@peppol/utils/type-repository/document-codecs/detection"
);
const { prepareIncomingDocument } = await import(
  "@peppol/utils/pipelines/receiving/prepare-document"
);
const teams = await import("@peppol/data/teams");
const companies = await import("@peppol/data/companies");
const integration = await import("@peppol/data/integrations/auth");
const validation = await import("@peppol/data/validation/client");
const events = await import("@core/data/rules/events");
const storage = await import("@peppol/data/offload/storage");
const receiving = await import("@peppol/utils/pipelines/receiving");

const { stub, sendAs4, recorded, sentEmails } = useSendingPipeline({
  transmission: () => ({}),
});
const validate = mock();
const persist = mock();
const externalRequest = mock(() => {
  throw new Error("Unexpected external request");
});
beforeEach(() => {
  stub(integration, "verifyIntegrationJwt").mockImplementation(async (token: string) => ({
    teamId: token === "unrelated-team" ? "team_2" : "team_1",
    companyId: company.id,
  }));
  stub(companies, "getCompanyById").mockResolvedValue({
    ...company,
    teamId: "team_1",
  });
  stub(teams, "getExtendedTeam").mockResolvedValue({
    id: "team_1",
    isPlayground: true,
  });
  validate.mockReset().mockResolvedValue({ result: "valid", errors: [] });
  stub(validation, "validateXmlDocument").mockImplementation(validate);
  stub(events, "publishEvent").mockImplementation(persist);
  stub(storage, "uploadDocumentOriginalPayload").mockImplementation(persist);
  stub(receiving, "receivingPipeline").mockImplementation(persist);
  stub(globalThis, "fetch").mockImplementation(externalRequest);
});

afterEach(() => {
  expect(externalRequest).not.toHaveBeenCalled();
  expect(persist).not.toHaveBeenCalled();
  expect(recorded).toHaveLength(0);
  expect(sentEmails).toHaveLength(0);
  expect(sendAs4).not.toHaveBeenCalled();
});

function upload(content: string | Blob, name = "input.bin") {
  const form = new FormData();
  form.append("file", new File([content], name));
  return form;
}

async function request(body: BodyInit, options: RequestInit = {}) {
  const res = await api.request("/c_1/parse", {
    method: "POST",
    headers: { Authorization: "Bearer test-integration" },
    body,
    ...options,
  });
  return { status: res.status, data: (await res.json()) as any };
}

function encode(
  key: DocumentProfileId,
  type: BillingDocumentTypeKey,
  format = getDocumentCodecForProfile(key, type)!,
) {
  const seller = {
    ...invoiceDocument().seller,
    phone: company.phone,
    email: company.email,
  };
  return format.encode(
    type === "invoice" || type === "selfBillingInvoice"
      ? invoiceDocument({ invoiceNumber: "INV-001", seller })
      : creditNoteDocument({
          creditNoteNumber: "CN-001",
          paymentTerms: { note: "Amount is credited to your account" },
          seller,
        }),
    {
      processId: format.peppol?.supportedProcessIds[0],
      senderAddress: "0208:1234567894",
      recipientAddress: "0208:0598726857",
      isDocumentValidationEnforced: true,
    },
  );
}

function metadata(level = "EN 16931", name = "factur-x.xml") {
  return `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">
      <fx:ConformanceLevel>${level}</fx:ConformanceLevel>
      <fx:Version>1.0</fx:Version>
      <fx:DocumentType>INVOICE</fx:DocumentType>
      <fx:DocumentFileName>${name}</fx:DocumentFileName>
    </rdf:Description>
  </rdf:RDF>`;
}

const cii = "en16931-cii";
const invoice = encode(cii, "invoice");

describe("POST /:companyId/parse", () => {
  it("authenticates before parsing", async () => {
    expect((await request(upload(invoice), { headers: {} })).status).toBe(401);
    expect(
      (
        await request(upload(invoice), {
          headers: { Authorization: "Bearer unrelated-team" },
        })
      ).status,
    ).toBe(401);
    expect(validate).not.toHaveBeenCalled();
  });

  it("accepts exactly one non-empty multipart file", async () => {
    const duplicate = upload(invoice);
    duplicate.append("file", new File([invoice], "second.xml"));
    for (const body of [new FormData(), upload(""), duplicate]) {
      expect(await request(body)).toMatchObject({
        status: 400,
        data: { code: "invalid_upload" },
      });
    }
    expect((await request(invoice)).status).toBe(415);
    expect(
      (
        await request("broken", {
          headers: {
            Authorization: "Bearer test-integration",
            "Content-Type": "multipart/form-data",
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(upload(invoice), {
          headers: {
            Authorization: "Bearer test-integration",
            "Content-Length": "30000000",
          },
        })
      ).status,
    ).toBe(413);
    expect(validate).not.toHaveBeenCalled();
  });

  it("limits both XML complexity and the number of embedded files", async () => {
    const many = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [i + ".txt", "Text"]));
    for (const input of ["<a>".repeat(129) + "</a>".repeat(129), embeddedPdf(many)]) {
      expect(await request(upload(input))).toMatchObject({
        status: 413,
        data: { code: "file_too_large" },
      });
    }
    expect(validate).not.toHaveBeenCalled();
  });

  it("rejects competing UBL declarations without defaulting to BIS Billing", async () => {
    const xml = invoiceXmlDocument().replace(
      /<cbc:CustomizationID>.*?<\/cbc:CustomizationID>/s,
      "<cbc:CustomizationID>urn:first</cbc:CustomizationID><cbc:CustomizationID>urn:other</cbc:CustomizationID>",
    );
    expect(await request(upload(xml))).toMatchObject({
      status: 422,
      data: { code: "unsupported_format" },
    });
    expect(validate).not.toHaveBeenCalled();
  });

  it("distinguishes legacy ZUGFeRD billing XML from a missing attachment", async () => {
    const xml =
      '<rsm:CrossIndustryDocument xmlns:rsm="urn:ferd:CrossIndustryDocument:invoice:1p0"/>';
    const legacy = { "ZUGFeRD-invoice.xml": xml };
    const xmp = metadata().replace("urn:factur-x:", "urn:ferd:");
    for (const file of [xml, embeddedPdf(legacy), embeddedPdf({ "factur-x.xml": invoice }, xmp)]) {
      expect(await request(upload(file))).toMatchObject({
        status: 422,
        data: { code: "unsupported_format" },
      });
    }
    expect(await request(upload(embeddedPdf({ ...legacy, "second.xml": invoice })))).toMatchObject({
      status: 422,
      data: { code: "ambiguous_xml" },
    });
    expect(validate).not.toHaveBeenCalled();
  });

  it("maps Peppol D16B and standalone CII to the same billing profile", async () => {
    const { ciiD16bEn16931Codec } = await import(
      "@peppol/utils/type-repository/document-codecs/cii/en16931"
    );
    const peppolXml = encode(cii, "invoice", ciiD16bEn16931Codec);
    expect(peppolXml).toContain(ciiD16bEn16931Codec.peppol.supportedProcessIds[0]);
    expect(peppolXml).not.toEqual(invoice);
    const standalone = await request(upload(invoice));
    expect(standalone).toMatchObject({ status: 200, data: { documentProfile: cii } });
    expect(await request(upload(peppolXml))).toEqual(standalone);
  });

  it("does not blame the upload for an unexpected decoder failure", async () => {
    const codec = detectDocumentCodec(invoice)!;
    stub(codec, "decode").mockImplementation(() => {
      throw new TypeError("Unexpected decoder failure");
    });
    const res = await api.request("/c_1/parse", {
      method: "POST",
      headers: { Authorization: "Bearer test-integration" },
      body: upload(invoice),
    });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("Unexpected decoder failure");
    expect(validate).not.toHaveBeenCalled();
  });

  it("counts decompressed metadata and attachments against the same PDF limit", async () => {
    const xmp = metadata().replace("</rdf:RDF>", `<!--${"x".repeat(1024 * 1024)}--></rdf:RDF>`);
    const pdf = embeddedPdf(
      { "factur-x.xml": invoice, "support.txt": "a".repeat(24 * 1024 * 1024) },
      xmp,
      true,
    );
    expect(pdf.length).toBeLessThan(1024 * 1024);
    expect(await request(upload(pdf))).toMatchObject({
      status: 413,
      data: { code: "file_too_large" },
    });
    expect(validate).not.toHaveBeenCalled();
  });

  it("accepts independent XRechnung samples and rejects the extension profile", async () => {
    const sample = async (name: string) =>
      request(
        upload(
          await Bun.file(import.meta.dir + "/fixtures/xrechnung-3.0.2/" + name + ".xml").text(),
        ),
      );
    expect((await sample("01.01a-INVOICE_ubl")).data.documentProfile).toBe("de-xrechnung-3-ubl");
    expect((await sample("01.01a-INVOICE_uncefact")).data.documentProfile).toBe(
      "de-xrechnung-3-cii",
    );
    expect((await sample("ubl-cn-br-de-15-test")).data.documentProfile).toBe("de-xrechnung-3-ubl");
    expect((await sample("04.01a-INVOICE_ubl")).data.code).toBe("unsupported_format");
  });

  for (const [profile, format, type] of [
    ["peppol-bis-billing-3-ubl", "ubl", "invoice"],
    ["peppol-bis-billing-3-ubl", "ubl", "creditNote"],
    ["peppol-bis-self-billing-3", "ubl", "selfBillingInvoice"],
    ["peppol-bis-self-billing-3", "ubl", "selfBillingCreditNote"],
    ["nl-si-ubl-2", "ubl", "invoice"],
    ["nl-si-ubl-2", "ubl", "creditNote"],
    ["de-xrechnung-3-ubl", "ubl", "invoice"],
    ["de-xrechnung-3-ubl", "ubl", "creditNote"],
    ["de-xrechnung-3-cii", "cii", "invoice"],
    ["de-xrechnung-3-cii", "cii", "creditNote"],
    [cii, "cii", "invoice"],
    [cii, "cii", "creditNote"],
  ] as const) {
    it(`returns the same ${profile} ${type} data as reception`, async () => {
      const xml = encode(profile, type);
      const registered = getDocumentCodecForProfile(profile, type)!.peppol!;
      const received = await prepareIncomingDocument({
        body: xml,
        company,
        senderId: "0208:1234567894",
        docTypeId: registered.docTypeId,
        processId: registered.supportedProcessIds[0],
      });
      const response = await request(upload(xml));
      expect(response).toEqual({
        status: 200,
        data: {
          success: true,
          documentType: type,
          documentProfile: profile,
          format,
          document: JSON.parse(JSON.stringify(received.parsedDocument)),
          validation: { result: "valid", errors: [] },
        },
      });
      expect(validate.mock.calls[0][0]).toBe(xml);
    });
  }

  for (const result of ["invalid", "not_supported", "error"]) {
    it(`keeps parsed data when validation reports ${result}`, async () => {
      const findings = {
        result,
        errors:
          result === "invalid"
            ? [
                {
                  ruleCode: "BR-01",
                  errorLevel: "ERROR",
                  errorMessage: "Missing ID",
                },
              ]
            : [],
      };
      validate.mockResolvedValue(findings);
      expect(await request(upload(invoiceXmlDocument()))).toMatchObject({
        status: 200,
        data: { success: true, documentType: "invoice", validation: findings },
      });
    });
  }

  for (const type of ["invoice", "creditNote"] as const) {
    it(`returns the embedded ${type} exactly as standalone CII`, async () => {
      const xml = encode(cii, type);
      const pdf = embeddedPdf({
        "metadata.xml": "<meta/>",
        "summary.xml": '<Invoice xmlns="urn:example:summary"/>',
        "readme.txt": "See attachment",
        [type === "invoice" ? "factur-x.xml" : "arbitrary.bin"]: xml,
      });
      const response = await request(upload(pdf));
      expect(response.status).toBe(200);
      const standalone = await request(upload(xml));
      expect(response.data).toEqual({
        ...standalone.data,
        format: "pdf",
        documentProfile: null,
      });
      expect(validate.mock.calls[0][0]).toBe(xml);
    });
  }

  for (const type of ["invoice", "creditNote"] as const) {
    it(`recognises hybrid metadata and validates only the ${type} XML`, async () => {
      const xml = encode(cii, type);
      const standalone = await request(upload(xml));
      const pdf = embeddedPdf({ "factur-x.xml": xml }, metadata());
      const response = await request(upload(pdf));
      expect(response.status).toBe(200);
      expect(response.data).toEqual({
        ...standalone.data,
        format: "pdf",
        documentProfile: "factur-x-en16931",
      });
      expect(validate).toHaveBeenLastCalledWith(xml, {
        profile: "de-zugferd-en16931",
      });
    });
  }

  it("keeps hybrid identification and mapped data when XML validation fails", async () => {
    const findings = {
      result: "invalid",
      errors: [{ ruleCode: "BR-CO-15", errorLevel: "ERROR", errorMessage: "Incorrect total" }],
    };
    validate.mockResolvedValue(findings);
    const pdf = embeddedPdf({ "factur-x.xml": invoice }, metadata());
    expect(await request(upload(pdf))).toMatchObject({
      status: 200,
      data: {
        documentProfile: "factur-x-en16931",
        format: "pdf",
        document: { invoiceNumber: "INV-001" },
        validation: findings,
      },
    });
  });

  it("recognises ZUGFeRD 2.0 XMP attributes independently of the prefix", async () => {
    const xmp = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
      <rdf:Description xmlns:z="urn:zugferd:pdfa:CrossIndustryDocument:invoice:2p0#"
        z:Version="2.0" z:ConformanceLevel="EN16931" z:DocumentType="INVOICE"
        z:DocumentFileName="zugferd-invoice.xml" />
    </rdf:RDF>`;
    const pdf = embeddedPdf({ "zugferd-invoice.xml": invoice }, xmp);
    expect((await request(upload(pdf))).data.documentProfile).toBe("factur-x-en16931");
  });

  it("does not infer a hybrid from incomplete or mismatched metadata", async () => {
    for (const xmp of [
      metadata("EN 16931", "other.xml"),
      metadata().replace("urn:factur-x:", "urn:other:"),
      metadata().replace("INVOICE", "OTHER"),
    ]) {
      const pdf = embeddedPdf({ "factur-x.xml": invoice }, xmp);
      expect(await request(upload(pdf))).toMatchObject({
        status: 200,
        data: { format: "pdf", documentProfile: null },
      });
    }
  });

  for (const level of ["MINIMUM", "BASIC WL", "BASIC", "EXTENDED", "XRECHNUNG"]) {
    it(`rejects a declared ${level} profile even with generic EN 16931 XML`, async () => {
      const pdf = embeddedPdf({ "factur-x.xml": invoice }, metadata(level));
      expect(await request(upload(pdf))).toMatchObject({
        status: 422,
        data: { code: "unsupported_format" },
      });
      expect(validate).not.toHaveBeenCalled();
    });
  }

  const fixtures = process.env.AFNOR_PARSE_FIXTURES;
  for (const [type, name] of [
    ["invoice", "UC5_F202500007_00-INV_20250702_EN16931_FX"],
    ["creditNote", "UC5b_F202500011_00-CN_20250703_EN16931_FX"],
  ] as const) {
    it.skipIf(!fixtures)(`matches the AFNOR ${type} PDF to its companion CII`, async () => {
      const file = `${fixtures}/${name}`;
      const xml = await request(upload(Bun.file(file + "_CII_Commentee.xml")));
      const pdf = await request(upload(Bun.file(file + ".pdf")));
      expect(xml).toMatchObject({
        status: 200,
        data: { documentType: type, format: "cii", documentProfile: "en16931-cii" },
      });
      expect(pdf.data).toEqual({ ...xml.data, format: "pdf", documentProfile: "factur-x-en16931" });
    });
  }

  for (const [code, content] of [
    ["malformed_xml", "<Invoice>"],
    ["malformed_xml", "<!DOCTYPE a><a/>"],
    ["malformed_xml", '<?xml version="1.0" encoding="ISO-8859-1"?><a/>'],
    ["unsupported_format", "<Other/>"],
    [
      "unsupported_format",
      '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"/>',
    ],
    ["unsupported_format", invoice.replace("CrossIndustryInvoice:100", "CrossIndustryInvoice:123")],
    ["unmappable_document", invoice.replaceAll("SupplyChainTradeTransaction", "Other")],
    ["unsupported_format", invoice.replace(">380<", ">999<")],
    ["unmappable_document", invoice.replaceAll("EUR", "ZZZ")],
    ["unreadable_pdf", "%PDF-broken"],
    ["unreadable_pdf", "%PDF-1.7\ninvalid\n%%EOF"],
    ["missing_xml", embeddedPdf({})],
    ["unsupported_format", embeddedPdf({}, metadata("BASIC"))],
    ["unsupported_format", invoice.replace(">380<", ">384<")],
    ["unsupported_format", invoice.replace(">380<", ">502<")],
    ["missing_xml", embeddedPdf({ "factur-x.xml": "<metadata/>" })],
    ["malformed_xml", embeddedPdf({ "factur-x.xml": "<broken>" })],
    [
      "unsupported_format",
      embeddedPdf({
        "factur-x.xml": invoice.replace("urn:cen.eu:en16931:2017", "urn:factur-x.eu:1p0:basic"),
      }),
    ],
    [
      "unsupported_format",
      embeddedPdf({ "factur-x.xml": encode("de-xrechnung-3-cii", "invoice") }, metadata()),
    ],
    ["unsupported_format", embeddedPdf({ "factur-x.xml": invoiceXmlDocument() }, metadata())],
    ["ambiguous_xml", embeddedPdf({ "factur-x.xml": invoice, "another.bin": invoice }, metadata())],
  ]) {
    it(`returns ${code} for ${content.startsWith("%PDF-") ? "PDF" : "XML"} input`, async () => {
      expect(await request(upload(content))).toMatchObject({
        status: 422,
        data: { success: false, code },
      });
      expect(validate).not.toHaveBeenCalled();
    });
  }
});
