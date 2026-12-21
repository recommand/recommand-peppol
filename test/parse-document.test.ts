import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { company, useSendingPipeline } from "@peppol/test/utils/sending-pipeline";
import {
  creditNoteDocument,
  frenchInvoiceDocument,
  invoiceDocument,
  invoiceXmlDocument,
} from "@peppol/test/e2e/documents";
import {
  FRANCE_NON_REGULATED_PROCESS_ID,
  FRANCE_REGULATED_PROCESS_ID,
  getFranceBillingProcessId,
} from "@peppol/utils/type-repository/peppol/france-process";
import type { DocumentProfileId } from "@peppol/utils/type-repository/document-profiles/catalogue";
import type {
  BillingDocumentTypeKey,
  DocumentTypeKey,
} from "@peppol/utils/type-repository/document-types/keys";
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

const ublNamespaces =
  'xmlns="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"';

function applicationResponse(customization: string, response: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<ApplicationResponse ${ublNamespaces}>
  ${customization}
  <cbc:ProfileID>urn:fdc:peppol.eu:poacc:bis:invoice_response:3</cbc:ProfileID>
  <cbc:ID>RESPONSE-7</cbc:ID>
  <cbc:IssueDate>2026-03-20</cbc:IssueDate>
  <cac:SenderParty>
    <cbc:EndpointID schemeID="0208">0428643097</cbc:EndpointID>
    <cac:PartyLegalEntity><cbc:RegistrationName>Buyer Company</cbc:RegistrationName></cac:PartyLegalEntity>
  </cac:SenderParty>
  <cac:ReceiverParty>
    <cbc:EndpointID schemeID="0208">0598726857</cbc:EndpointID>
    <cac:PartyLegalEntity><cbc:RegistrationName>Seller Company</cbc:RegistrationName></cac:PartyLegalEntity>
  </cac:ReceiverParty>
  <cac:DocumentResponse>
    ${response}
  </cac:DocumentResponse>
</ApplicationResponse>`;
}

const invoiceResponseCustomization =
  "<cbc:CustomizationID>urn:fdc:peppol.eu:poacc:trns:invoice_response:3</cbc:CustomizationID>";
const mlrCustomization = "<cbc:CustomizationID>urn:fdc:peppol.eu:poacc:trns:mlr:3</cbc:CustomizationID>";
const rejectedInvoice = `<cac:Response>
      <cbc:ResponseCode>RE</cbc:ResponseCode>
      <cac:Status>
        <cbc:StatusReasonCode listID="OPStatusReason">REF</cbc:StatusReasonCode>
        <cbc:StatusReason>Purchase order reference is missing.</cbc:StatusReason>
      </cac:Status>
    </cac:Response>
    <cac:DocumentReference>
      <cbc:ID>INV-2026-0042</cbc:ID>
      <cbc:IssueDate>2026-03-15</cbc:IssueDate>
      <cbc:DocumentTypeCode>380</cbc:DocumentTypeCode>
    </cac:DocumentReference>`;
const rejectedMessage = `<cac:Response>
      <cbc:ResponseCode>RE</cbc:ResponseCode>
      <cbc:Description>The document failed validation.</cbc:Description>
    </cac:Response>
    <cac:DocumentReference><cbc:ID>ENVELOPE-42</cbc:ID></cac:DocumentReference>`;

async function receive(
  xml: string,
  profile: DocumentProfileId,
  type: DocumentTypeKey,
  processId?: string,
) {
  const registered = getDocumentCodecForProfile(profile, type)!.peppol!;
  const received = await prepareIncomingDocument({
    body: xml,
    company,
    senderId: "0208:0428643097",
    docTypeId: registered.docTypeId,
    processId: processId ?? registered.supportedProcessIds[0],
  });
  expect(received.type).toBe(type);
  return JSON.parse(JSON.stringify(received.parsedDocument));
}

describe("parsing Peppol responses", () => {
  for (const [type, profile, xml, expected] of [
    [
      "invoiceResponse",
      "peppol-bis-invoice-response-3",
      applicationResponse(invoiceResponseCustomization, rejectedInvoice),
      {
        invoiceResponseNumber: "RESPONSE-7",
        status: "rejected",
        clarifications: [
          {
            type: "reason",
            code: "references_incorrect",
            description: "Purchase order reference is missing.",
          },
        ],
        documentReference: { id: "INV-2026-0042", issueDate: "2026-03-15", documentTypeCode: "380" },
      },
    ],
    [
      "messageLevelResponse",
      "peppol-bis-message-level-response-3",
      applicationResponse(mlrCustomization, rejectedMessage),
      { id: "RESPONSE-7", responseCode: "RE", envelopeId: "ENVELOPE-42" },
    ],
  ] as const) {
    it(`reads ${type} by its declaration, as reception does`, async () => {
      const response = await request(upload(xml));
      expect(response).toEqual({
        status: 200,
        data: {
          success: true,
          documentType: type,
          documentProfile: profile,
          format: "ubl",
          document: await receive(xml, profile, type),
          validation: { result: "valid", errors: [] },
        },
      });
      expect(response.data.document).toMatchObject(expected);
      expect(validate).toHaveBeenLastCalledWith(xml, { profile: undefined });
    });
  }

  for (const [name, customization] of [
    ["a missing", ""],
    ["an empty", "<cbc:CustomizationID> </cbc:CustomizationID>"],
    ["an unknown", "<cbc:CustomizationID>urn:fdc:peppol.eu:poacc:trns:order_response:3</cbc:CustomizationID>"],
    ["a competing", invoiceResponseCustomization + mlrCustomization],
  ]) {
    it(`rejects an ApplicationResponse with ${name} specification`, async () => {
      expect(await request(upload(applicationResponse(customization, rejectedInvoice)))).toMatchObject({
        status: 422,
        data: { success: false, code: "unsupported_format" },
      });
      expect(validate).not.toHaveBeenCalled();
    });
  }

  for (const result of ["invalid", "not_supported", "error"]) {
    it(`returns the mapped response when validation reports ${result}`, async () => {
      const findings = { result, errors: [] };
      validate.mockResolvedValue(findings);
      const xml = applicationResponse(mlrCustomization, rejectedMessage);
      expect(await request(upload(xml))).toMatchObject({
        status: 200,
        data: { documentType: "messageLevelResponse", validation: findings },
      });
    });
  }

  const peppolFixtures = process.env.PEPPOL_PARSE_FIXTURES;
  for (const [file, type, expected] of [
    ["T111-uc003-Invoice is accepted.xml", "invoiceResponse", { status: "accepted" }],
    [
      "T111-uc004a-Invoice is rejected.xml",
      "invoiceResponse",
      {
        status: "rejected",
        clarifications: [{ type: "reason", code: "references_incorrect" }],
        documentReference: { id: "inv021", documentTypeCode: "380" },
      },
    ],
    [
      "T111-uc006a-Under query missing information.xml",
      "invoiceResponse",
      {
        status: "under_query",
        effectiveDate: "2017-12-02",
        clarifications: [
          { type: "reason", code: "references_incorrect", conditions: [{ attributeId: "BT-13" }] },
          { type: "action", code: "provide_information" },
        ],
      },
    ],
    ["snippet-1.xml", "messageLevelResponse", { responseCode: "AB", envelopeId: "EnvelopeID-12456789" }],
    ["snippet-3.xml", "messageLevelResponse", { responseCode: "RE", envelopeId: "EnvelopeID-12456789" }],
  ] as const) {
    it.skipIf(!peppolFixtures)(`reads the OpenPeppol example ${file}`, async () => {
      const xml = await Bun.file(`${peppolFixtures}/${file}`).text();
      const response = await request(upload(xml));
      expect(response).toMatchObject({ status: 200, data: { documentType: type, format: "ubl" } });
      expect(response.data.document).toMatchObject(expected);
      expect(response.data.document).toEqual(await receive(xml, response.data.documentProfile, type));
    });
  }
});

function encodeFrench(
  profile: DocumentProfileId,
  type: "invoice" | "creditNote",
  businessProcess: "REGULATED" | "NON_REGULATED",
) {
  return getDocumentCodecForProfile(profile, type)!.encode(frenchDocument(type, businessProcess) as any, {
    processId: getFranceBillingProcessId(businessProcess),
    senderAddress: "0225:303265045",
    recipientAddress: "0225:341815675",
    isDocumentValidationEnforced: true,
  });
}

function frenchDocument(type: "invoice" | "creditNote", businessProcess: "REGULATED" | "NON_REGULATED") {
  const { invoiceNumber, ...invoice } = frenchInvoiceDocument({
    invoiceNumber: "FR-INV-001",
    countrySpecific: {
      country: "FR",
      billingMode: "S1",
      businessProcess,
      recoveryCostsNote: "Indemnité forfaitaire de 40 EUR pour frais de recouvrement.",
      latePaymentPenaltiesNote: "Pénalités de retard selon les conditions de paiement.",
      earlyPaymentDiscountNote: "Aucun escompte accordé pour paiement anticipé.",
    },
  });
  return type === "invoice"
    ? { invoiceNumber, ...invoice }
    : creditNoteDocument({
        ...invoice,
        creditNoteNumber: "FR-CN-001",
        invoiceReferences: [{ id: "FR-INV-000", issueDate: "2026-01-01" }],
      });
}

describe("parsing generic EN 16931 UBL", () => {
  const generic = (xml: string) =>
    xml.replace(
      /<cbc:CustomizationID>.*?<\/cbc:CustomizationID>/s,
      "<cbc:CustomizationID>urn:cen.eu:en16931:2017</cbc:CustomizationID>",
    );

  for (const type of ["invoice", "creditNote"] as const) {
    it(`reads a plain EN 16931 ${type} with the same data as BIS Billing`, async () => {
      const bis = encode("peppol-bis-billing-3-ubl", type);
      const xml = generic(bis);
      expect(xml).not.toEqual(bis);
      const response = await request(upload(xml));
      expect(response).toMatchObject({
        status: 200,
        data: { documentType: type, documentProfile: "en16931-ubl", format: "ubl" },
      });
      expect(validate).toHaveBeenLastCalledWith(xml, {});
      const reference = await request(upload(bis));
      expect(reference.data.documentProfile).toBe("peppol-bis-billing-3-ubl");
      expect(response.data.document).toEqual(reference.data.document);
    });

    it(`reads a French CIUS ${type} as generic EN 16931, like its CII form`, async () => {
      const ubl = encodeFrench("fr-cius-ubl", type, "REGULATED");
      expect(ubl).toContain("<cbc:CustomizationID>urn:cen.eu:en16931:2017</cbc:CustomizationID>");
      const response = await request(upload(ubl));
      expect(response).toMatchObject({
        status: 200,
        data: { documentType: type, documentProfile: "en16931-ubl", format: "ubl" },
      });
      expect(response.data.document).not.toHaveProperty("countrySpecific");
      const cii = await request(upload(encodeFrench("fr-cius-cii", type, "REGULATED")));
      expect(cii).toMatchObject({ status: 200, data: { documentProfile: "en16931-cii" } });
    });
  }

  it("still rejects an unknown UBL specification", async () => {
    const xml = invoiceXmlDocument().replace(
      /<cbc:CustomizationID>.*?<\/cbc:CustomizationID>/s,
      "<cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:example:cius</cbc:CustomizationID>",
    );
    expect(await request(upload(xml))).toMatchObject({
      status: 422,
      data: { code: "unsupported_format" },
    });
  });
});

describe("parsing French EXTENDED-CTC-FR", () => {
  for (const [profile, format] of [
    ["fr-extended-ubl", "ubl"],
    ["fr-extended-cii", "cii"],
  ] as const) {
    for (const type of ["invoice", "creditNote"] as const) {
      it(`reads a ${profile} ${type} without inventing its business process`, async () => {
        const xml = encodeFrench(profile, type, "NON_REGULATED");
        const response = await request(upload(xml));
        expect(response).toMatchObject({
          status: 200,
          data: { documentType: type, documentProfile: profile, format },
        });
        const { countrySpecific, ...document } = response.data.document;
        expect(countrySpecific).toEqual({
          country: "FR",
          billingMode: "S1",
          recoveryCostsNote: "Indemnité forfaitaire de 40 EUR pour frais de recouvrement.",
          latePaymentPenaltiesNote: "Pénalités de retard selon les conditions de paiement.",
          earlyPaymentDiscountNote: "Aucun escompte accordé pour paiement anticipé.",
        });
        expect(validate).toHaveBeenLastCalledWith(xml, { profile: "fr-extended" });

        // Reception reads the same data and adds the process the file travelled over.
        for (const [processId, businessProcess] of [
          [FRANCE_NON_REGULATED_PROCESS_ID, "NON_REGULATED"],
          [FRANCE_REGULATED_PROCESS_ID, "REGULATED"],
        ]) {
          expect(await receive(xml, profile, type, processId)).toEqual({
            ...document,
            countrySpecific: { ...countrySpecific, businessProcess },
          });
        }
      });
    }

    it(`keeps a generic EN 16931 ${format} declaration apart from French Extended`, async () => {
      const xml = encodeFrench(profile, "invoice", "REGULATED").replace(
          "urn:cen.eu:en16931:2017#conformant#urn.cpro.gouv.fr:1p0:extended-ctc-fr",
          "urn:cen.eu:en16931:2017",
        );
      const response = await request(upload(xml));
      expect(response).toMatchObject({
        status: 200,
        data: { documentProfile: `en16931-${format}`, format },
      });
      expect(response.data.document).not.toHaveProperty("countrySpecific");
    });
  }

  it("returns a French Extended file with invalid business data and its findings", async () => {
    const findings = {
      result: "invalid",
      errors: [{ ruleCode: "BR-FR-12", errorLevel: "ERROR", errorMessage: "Invalid SIREN" }],
    };
    validate.mockResolvedValue(findings);
    const xml = encodeFrench("fr-extended-cii", "invoice", "REGULATED");
    expect(await request(upload(xml))).toMatchObject({
      status: 200,
      data: { documentProfile: "fr-extended-cii", validation: findings },
    });
    expect(await request(upload(xml.replace("<ram:ID>S1</ram:ID>", "<ram:ID>X9</ram:ID>")))).toMatchObject({
      status: 422,
      data: { code: "unmappable_document" },
    });
  });

  it("rejects a PDF that embeds French Extended XML", async () => {
    const xml = encodeFrench("fr-extended-cii", "invoice", "REGULATED");
    for (const xmp of [undefined, metadata("EXTENDED")]) {
      expect(await request(upload(embeddedPdf({ "factur-x.xml": xml }, xmp)))).toMatchObject({
        status: 422,
        data: { code: "unsupported_format" },
      });
    }
    expect(validate).not.toHaveBeenCalled();
  });
});

const cdarNamespaces =
  'xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossDomainAcknowledgementAndResponse:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100"';

function cdar(options: { context: string; document: string; acknowledgement: string }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossDomainAcknowledgementAndResponse ${cdarNamespaces}>
  <rsm:ExchangedDocumentContext>${options.context}</rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument>${options.document}</rsm:ExchangedDocument>
  <rsm:AcknowledgementDocument>
    <ram:MultipleReferencesIndicator><udt:Indicator>false</udt:Indicator></ram:MultipleReferencesIndicator>
    ${options.acknowledgement}
  </rsm:AcknowledgementDocument>
</rsm:CrossDomainAcknowledgementAndResponse>`;
}

const guideline = (id: string) =>
  `<ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${id}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter>`;

// A buyer disputing an invoice, status 207 with a reason and a requested action.
const disputedInvoice = cdar({
  context: `<ram:BusinessProcessSpecifiedDocumentContextParameter><ram:ID>REGULATED</ram:ID></ram:BusinessProcessSpecifiedDocumentContextParameter>${guideline("urn.cpro.gouv.fr:1p0:CDV:invoice")}`,
  document: `<ram:ID>CDV-2026-0007</ram:ID>
    <ram:IssueDateTime><udt:DateTimeString format="204">20260320101500</udt:DateTimeString></ram:IssueDateTime>
    <ram:SenderTradeParty><ram:RoleCode>WK</ram:RoleCode></ram:SenderTradeParty>
    <ram:IssuerTradeParty><ram:GlobalID schemeID="0002">341815675</ram:GlobalID><ram:RoleCode>BY</ram:RoleCode></ram:IssuerTradeParty>
    <ram:RecipientTradeParty>
      <ram:GlobalID schemeID="0002">303265045</ram:GlobalID>
      <ram:RoleCode>SE</ram:RoleCode>
      <ram:URIUniversalCommunication><ram:URIID schemeID="0225">303265045_STATUTS</ram:URIID></ram:URIUniversalCommunication>
    </ram:RecipientTradeParty>`,
  acknowledgement: `<ram:TypeCode>23</ram:TypeCode>
    <ram:IssueDateTime><udt:DateTimeString format="204">20260320100000</udt:DateTimeString></ram:IssueDateTime>
    <ram:ReferenceReferencedDocument>
      <ram:IssuerAssignedID>F2026-042</ram:IssuerAssignedID>
      <ram:TypeCode>380</ram:TypeCode>
      <ram:FormattedIssueDateTime><qdt:DateTimeString format="102">20260315</qdt:DateTimeString></ram:FormattedIssueDateTime>
      <ram:ProcessConditionCode>207</ram:ProcessConditionCode>
      <ram:IssuerTradeParty><ram:GlobalID schemeID="0002">303265045</ram:GlobalID></ram:IssuerTradeParty>
      <ram:SpecifiedDocumentStatus>
        <ram:ReasonCode>TX_TVA_ERR</ram:ReasonCode>
        <ram:Reason>Taux de TVA erroné</ram:Reason>
        <ram:RequestedActionCode>NIN</ram:RequestedActionCode>
        <ram:RequestedAction>Émettre une facture rectificative</ram:RequestedAction>
        <ram:SequenceNumeric>1</ram:SequenceNumeric>
      </ram:SpecifiedDocumentStatus>
    </ram:ReferenceReferencedDocument>`,
});

// A platform rejecting a lifecycle status message: no business process, status 601.
const rejectedStatusMessage = cdar({
  context: guideline("urn.cpro.gouv.fr:1p0:CDV:messageCDV"),
  document: `<ram:ID>CDV-2026-0008</ram:ID>
    <ram:IssueDateTime><udt:DateTimeString format="204">20260320113000</udt:DateTimeString></ram:IssueDateTime>
    <ram:SenderTradeParty><ram:GlobalID schemeID="0238">9998</ram:GlobalID><ram:RoleCode>WK</ram:RoleCode></ram:SenderTradeParty>
    <ram:IssuerTradeParty><ram:GlobalID schemeID="0238">9998</ram:GlobalID><ram:RoleCode>WK</ram:RoleCode></ram:IssuerTradeParty>
    <ram:RecipientTradeParty><ram:GlobalID schemeID="0002">341815675</ram:GlobalID><ram:RoleCode>BY</ram:RoleCode></ram:RecipientTradeParty>`,
  acknowledgement: `<ram:TypeCode>305</ram:TypeCode>
    <ram:IssueDateTime><udt:DateTimeString format="204">20260320113000</udt:DateTimeString></ram:IssueDateTime>
    <ram:ReferenceReferencedDocument>
      <ram:IssuerAssignedID>CDV-2026-0007</ram:IssuerAssignedID>
      <ram:TypeCode>305</ram:TypeCode>
      <ram:ReferenceTypeCode>urn.cpro.gouv.fr:1p0:CDV:messageCDV</ram:ReferenceTypeCode>
      <ram:FormattedIssueDateTime><qdt:DateTimeString format="204">20260320101500</qdt:DateTimeString></ram:FormattedIssueDateTime>
      <ram:ProcessConditionCode>601</ram:ProcessConditionCode>
      <ram:SpecifiedDocumentStatus>
        <ram:ReasonCode>REJ_SEMAN</ram:ReasonCode>
        <ram:Reason>Rejet sémantique</ram:Reason>
        <ram:SequenceNumeric>1</ram:SequenceNumeric>
      </ram:SpecifiedDocumentStatus>
    </ram:ReferenceReferencedDocument>`,
});

describe("parsing French CDAR lifecycle messages", () => {
  for (const [name, xml, expected] of [
    [
      "an invoice status",
      disputedInvoice,
      {
        id: "CDV-2026-0007",
        businessProcess: "REGULATED",
        phase: "23",
        statusCode: "207",
        invoiceId: "F2026-042",
        invoiceTypeCode: "380",
        invoiceIssueDate: "2026-03-15",
        issuerRole: "BY",
        reasonCode: "TX_TVA_ERR",
        reason: "Taux de TVA erroné",
        requestedActionCode: "NIN",
      },
    ],
    [
      "a response to a lifecycle message",
      rejectedStatusMessage,
      {
        id: "CDV-2026-0008",
        phase: "305",
        statusCode: "601",
        invoiceId: "CDV-2026-0007",
        invoiceTypeCode: "305",
        reasonCode: "REJ_SEMAN",
      },
    ],
  ] as const) {
    it(`reads ${name} as reception does`, async () => {
      const response = await request(upload(xml));
      expect(response).toEqual({
        status: 200,
        data: {
          success: true,
          documentType: "frenchInvoicingCdar",
          documentProfile: "fr-cdar",
          format: "cdar",
          document: await receive(xml, "fr-cdar", "frenchInvoicingCdar"),
          validation: { result: "valid", errors: [] },
        },
      });
      expect(response.data.document).toMatchObject(expected);
      expect(validate).toHaveBeenLastCalledWith(xml, { profile: undefined });
    });
  }

  it("keeps an absent business process absent", async () => {
    const { data } = await request(upload(rejectedStatusMessage));
    expect(data.document).not.toHaveProperty("businessProcess");
  });

  for (const result of ["invalid", "not_supported", "error"]) {
    it(`reports a CDAR validation result of ${result} with the mapped status`, async () => {
      const findings = { result, errors: [] };
      validate.mockResolvedValue(findings);
      expect(await request(upload(disputedInvoice))).toMatchObject({
        status: 200,
        data: { documentType: "frenchInvoicingCdar", document: { statusCode: "207" }, validation: findings },
      });
    });
  }

  for (const [name, xml] of [
    [
      "an acknowledgement for the public invoicing portal",
      disputedInvoice.replace("urn.cpro.gouv.fr:1p0:CDV:invoice", "urn.cpro.gouv.fr:1p0:CDV:einvoicingF2"),
    ],
    ["a CDAR without a guideline", disputedInvoice.replace(guideline("urn.cpro.gouv.fr:1p0:CDV:invoice"), "")],
    [
      "a CDAR inside a business document envelope",
      `<StandardBusinessDocument xmlns="http://www.unece.org/cefact/namespaces/StandardBusinessDocumentHeader">${disputedInvoice.replace(/^<\?xml[^>]*>/, "")}</StandardBusinessDocument>`,
    ],
  ]) {
    it(`rejects ${name}`, async () => {
      expect(await request(upload(xml))).toMatchObject({
        status: 422,
        data: { code: "unsupported_format" },
      });
      expect(validate).not.toHaveBeenCalled();
    });
  }
});

describe("parsing the AFNOR XP Z12-012 examples", () => {
  const fixtures = process.env.AFNOR_PARSE_FIXTURES;
  const read = (name: string) => Bun.file(`${fixtures}/${name}`).text();

  for (const [name, profile] of [
    ["UC1_F202500003_00-INV_20250701_EXTENDED-CTC-FR_UBL_Commentee.xml", "fr-extended-ubl"],
    ["UC1_F202500003_00-INV_20250701_EXTENDED-CTC-FR_CII_Commentee.xml", "fr-extended-cii"],
  ] as const) {
    it.skipIf(!fixtures)(`reads the French Extended invoice ${name}`, async () => {
      const response = await request(upload(await read(name)));
      expect(response).toMatchObject({
        status: 200,
        data: {
          documentType: "invoice",
          documentProfile: profile,
          document: { invoiceNumber: "F202500003", countrySpecific: { country: "FR" } },
        },
      });
      expect(response.data.document.countrySpecific).not.toHaveProperty("businessProcess");
      expect(validate).toHaveBeenLastCalledWith(expect.any(String), { profile: "fr-extended" });
    });
  }

  // The examples have no Extended credit note. The EN 16931 one is declared Extended
  // instead, which exercises the credit note mapping with data written by someone else.
  const extendedId = "urn:cen.eu:en16931:2017#conformant#urn.cpro.gouv.fr:1p0:extended-ctc-fr";
  for (const [name, declaration, extendedDeclaration, profile] of [
    [
      "UC5b_F202500011_00-CN_20250703_EN16931_UBL_Commentee.xml",
      "<cbc:CustomizationID>urn:cen.eu:en16931:2017</cbc:CustomizationID>",
      `<cbc:CustomizationID>${extendedId}</cbc:CustomizationID>`,
      "fr-extended-ubl",
    ],
    [
      "UC5b_F202500011_00-CN_20250703_EN16931_FX_CII_Commentee.xml",
      /<ram:GuidelineSpecifiedDocumentContextParameter>\s*<ram:ID>[^<]*<\/ram:ID>/,
      `<ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${extendedId}</ram:ID>`,
      "fr-extended-cii",
    ],
  ] as const) {
    it.skipIf(!fixtures)(`reads ${name} declared as French Extended`, async () => {
      const xml = await read(name);
      const extended = xml.replace(declaration, extendedDeclaration);
      expect(extended).not.toEqual(xml);
      expect(await request(upload(extended))).toMatchObject({
        status: 200,
        data: {
          documentType: "creditNote",
          documentProfile: profile,
          document: { creditNoteNumber: "F202500011", countrySpecific: { country: "FR" } },
        },
      });
    });
  }

  for (const [name, expected] of [
    ["UC1_F202500003_01-CDV-200_Deposee.xml", { statusCode: "200", phase: "305" }],
    ["UC1_F202500003_02-CDV-202_Recue.xml", { statusCode: "202" }],
    ["UC1_F202500003_03-CDV-203_Mise_a_disposition.xml", { statusCode: "203" }],
    ["UC1_F202500003_04-CDV-204_Prise_en_charge.xml", { statusCode: "204" }],
    ["UC1_F202500003_05-CDV-205_Approuvee.xml", { statusCode: "205" }],
    ["UC1_F202500003_06-CDV-211_Paiement_transmis.xml", { statusCode: "211" }],
    ["UC1_F202500003_07-CDV-212_Encaissee.xml", { statusCode: "212" }],
    ["UC4_F202500006_04-CDV-207_En_litige.xml", { statusCode: "207", reasonCode: "TX_TVA_ERR" }],
  ] as const) {
    it.skipIf(!fixtures)(`reads the lifecycle status ${name} as reception does`, async () => {
      const xml = await read(name);
      const response = await request(upload(xml));
      expect(response).toMatchObject({
        status: 200,
        data: {
          documentType: "frenchInvoicingCdar",
          documentProfile: "fr-cdar",
          format: "cdar",
          document: { businessProcess: "REGULATED", ...expected },
        },
      });
      expect(response.data.document.invoiceId).toMatch(/^F20250000[36]$/);
      expect(response.data.document).toEqual(
        await receive(xml.replace(/^﻿/, ""), "fr-cdar", "frenchInvoicingCdar"),
      );
    });
  }

  for (const name of [
    "UC1_F202500003_01-CDV-200_Deposee_POUR_PPF.xml",
    "UC1_F202500003_07-CDV-212_Encaissee_POUR_PPF.xml",
  ]) {
    it.skipIf(!fixtures)(`rejects the portal acknowledgement ${name}`, async () => {
      expect(await request(upload(await read(name)))).toMatchObject({
        status: 422,
        data: { code: "unsupported_format" },
      });
    });
  }
});
