/**
 * The Invoice Response: the answer a buyer gives to an invoice or credit note it
 * received (Peppol BIS Invoice Response 3, transaction T111).
 */

import { describe, expect, it } from "bun:test";
import type { Company } from "@peppol/data/companies";
import { prepareIncomingDocument } from "@peppol/utils/pipelines/receiving/prepare-document";
import { prepareJsonDocument } from "@peppol/utils/pipelines/sending/prepare-json-document";
import { prepareXmlDocument } from "@peppol/utils/pipelines/sending/prepare-xml-document";
import { renderInvoiceResponse } from "@peppol/utils/document-renderer";
import { parseInvoiceResponseFromXML } from "@peppol/utils/parsing/invoice-response/from-xml";
import { INVOICE_RESPONSE_CODES } from "@peppol/utils/parsing/invoice-response/schemas";
import { sendDocumentSchema } from "@peppol/utils/parsing/send-document";
import { detectDocumentFormat } from "@peppol/utils/type-repository/document-formats";
import { peppolUblInvoiceResponseFormat } from "@peppol/utils/type-repository/document-formats/peppol-ubl-invoice-response";
import { invoiceResponseDocumentType } from "@peppol/utils/type-repository/document-types/invoiceResponse";
import { resolveDocTypeId } from "@peppol/utils/type-repository/receiving-capabilities";

const PROCESS_ID = "urn:fdc:peppol.eu:poacc:bis:invoice_response:3";
const BILLING_WITH_RESPONSE = "urn:peppol:bis:billing_with_response";
const BUYER_ADDRESS = "0208:0428643097";
const SELLER_ADDRESS = "0208:0598726857";

function invoiceResponseXml(options: {
  responseCode?: string;
  profileId?: string;
  customizationId?: string;
  documentTypeCode?: string;
  response?: string;
  parties?: string;
  senderName?: string;
} = {}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<ApplicationResponse xmlns="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>${options.customizationId ?? "urn:fdc:peppol.eu:poacc:trns:invoice_response:3"}</cbc:CustomizationID>
  <cbc:ProfileID>${options.profileId ?? PROCESS_ID}</cbc:ProfileID>
  <cbc:ID>RESPONSE-7</cbc:ID>
  <cbc:IssueDate>2026-03-20</cbc:IssueDate>
  <cac:SenderParty>
    <cbc:EndpointID schemeID="0208">0428643097</cbc:EndpointID>
    <cac:PartyLegalEntity>
      <cbc:RegistrationName>${options.senderName ?? "Buyer Company"}</cbc:RegistrationName>
    </cac:PartyLegalEntity>
  </cac:SenderParty>
  <cac:ReceiverParty>
    <cbc:EndpointID schemeID="0208">0598726857</cbc:EndpointID>
    <cac:PartyLegalEntity>
      <cbc:RegistrationName>Seller Company</cbc:RegistrationName>
    </cac:PartyLegalEntity>
  </cac:ReceiverParty>
  <cac:DocumentResponse>
    <cac:Response>
      <cbc:ResponseCode>${options.responseCode ?? "AP"}</cbc:ResponseCode>${options.response ?? ""}
    </cac:Response>
    <cac:DocumentReference>
      <cbc:ID>INV-2026-0042</cbc:ID>
      <cbc:IssueDate>2026-03-15</cbc:IssueDate>
      <cbc:DocumentTypeCode>${options.documentTypeCode ?? "380"}</cbc:DocumentTypeCode>
    </cac:DocumentReference>${options.parties ?? ""}
  </cac:DocumentResponse>
</ApplicationResponse>`;
}

const company = { name: "Buyer Company", country: "BE" } as Company;

function sendRequest(document: Record<string, unknown>) {
  return sendDocumentSchema.safeParse({
    recipient: SELLER_ADDRESS,
    documentType: "invoiceResponse",
    document: {
      responseCode: "AP",
      documentReference: { id: "INV-2026-0042", documentTypeCode: "380" },
      receiver: { name: "Seller Company" },
      ...document,
    },
  });
}

function issues(result: ReturnType<typeof sendRequest>): Record<string, string> {
  if (result.success) return {};
  return Object.fromEntries(
    result.error.issues.map((issue) => [issue.path.join("."), issue.message]),
  );
}

describe("reading an invoice response", () => {
  it("is recognised by its customization, under either profile it may declare", () => {
    for (const profileId of [PROCESS_ID, BILLING_WITH_RESPONSE]) {
      const xml = invoiceResponseXml({ profileId });
      expect(detectDocumentFormat(xml)?.key).toBe("peppol-ubl-invoice-response");
      expect(parseInvoiceResponseFromXML(xml).responseCode).toBe("AP");
    }
  });

  it("is recognised when its customization extends the Peppol one", () => {
    const xml = invoiceResponseXml({
      customizationId: "urn:fdc:peppol.eu:poacc:trns:invoice_response:3#conformant#urn:example:extension",
    });

    expect(detectDocumentFormat(xml)?.key).toBe("peppol-ubl-invoice-response");
  });

  it("reads every status", () => {
    for (const responseCode of INVOICE_RESPONSE_CODES) {
      const parsed = parseInvoiceResponseFromXML(invoiceResponseXml({ responseCode }));
      expect(parsed.responseCode).toBe(responseCode);
    }
  });

  it("reads the response, the invoice it answers and both parties", () => {
    expect(parseInvoiceResponseFromXML(invoiceResponseXml())).toEqual({
      id: "RESPONSE-7",
      issueDate: "2026-03-20",
      issueTime: null,
      note: null,
      responseCode: "AP",
      effectiveDate: null,
      clarifications: [],
      documentReference: {
        id: "INV-2026-0042",
        issueDate: "2026-03-15",
        documentTypeCode: "380",
      },
      sender: {
        name: "Buyer Company",
        electronicAddress: { scheme: "0208", identifier: "0428643097" },
        partyIdentifier: null,
        contact: null,
      },
      receiver: {
        name: "Seller Company",
        electronicAddress: { scheme: "0208", identifier: "0598726857" },
        partyIdentifier: null,
      },
      seller: null,
      buyer: null,
    });
  });

  it("reads reasons, actions and the conditions they come with", () => {
    const parsed = parseInvoiceResponseFromXML(
      invoiceResponseXml({
        responseCode: "UQ",
        response: `
      <cbc:EffectiveDate>2026-03-21</cbc:EffectiveDate>
      <cac:Status>
        <cbc:StatusReasonCode listID="OPStatusReason">REF</cbc:StatusReasonCode>
        <cbc:StatusReason>The purchase order number is missing.</cbc:StatusReason>
        <cac:Condition>
          <cbc:AttributeID>BT-13</cbc:AttributeID>
          <cbc:Description>PO-7781</cbc:Description>
        </cac:Condition>
        <cac:Condition>
          <cbc:AttributeID>BT-10</cbc:AttributeID>
        </cac:Condition>
      </cac:Status>
      <cac:Status>
        <cbc:StatusReasonCode listID="OPStatusAction">PIN</cbc:StatusReasonCode>
      </cac:Status>
      <cac:Status>
        <cbc:StatusReason>Processing continues once the reference is known.</cbc:StatusReason>
      </cac:Status>`,
      }),
    );

    expect(parsed.effectiveDate).toBe("2026-03-21");
    expect(parsed.clarifications).toEqual([
      {
        type: "reason",
        code: "REF",
        description: "The purchase order number is missing.",
        conditions: [
          { attributeId: "BT-13", description: "PO-7781" },
          { attributeId: "BT-10", description: null },
        ],
      },
      { type: "action", code: "PIN", description: null, conditions: [] },
      {
        type: null,
        code: null,
        description: "Processing continues once the reference is known.",
        conditions: [],
      },
    ]);
  });

  it("reads a partial payment", () => {
    const parsed = parseInvoiceResponseFromXML(
      invoiceResponseXml({
        responseCode: "PD",
        response: `
      <cac:Status>
        <cbc:StatusReasonCode listID="OPStatusReason">PPD</cbc:StatusReasonCode>
        <cbc:StatusReason>400.00 EUR of 1000.00 EUR was paid.</cbc:StatusReason>
      </cac:Status>`,
      }),
    );

    expect(parsed.responseCode).toBe("PD");
    expect(parsed.clarifications[0]).toMatchObject({
      type: "reason",
      code: "PPD",
      description: "400.00 EUR of 1000.00 EUR was paid.",
    });
  });

  it("reads the buyer and seller of the invoice when a service provider answers", () => {
    const parsed = parseInvoiceResponseFromXML(
      invoiceResponseXml({
        senderName: "Invoice Processing Service",
        parties: `
    <cac:IssuerParty>
      <cac:PartyIdentification>
        <cbc:ID schemeID="0208">0598726857</cbc:ID>
      </cac:PartyIdentification>
      <cac:PartyName>
        <cbc:Name>Seller Company</cbc:Name>
      </cac:PartyName>
    </cac:IssuerParty>
    <cac:RecipientParty>
      <cac:PartyIdentification>
        <cbc:ID>BUYER-12</cbc:ID>
      </cac:PartyIdentification>
      <cac:PartyName>
        <cbc:Name>Buyer Company</cbc:Name>
      </cac:PartyName>
    </cac:RecipientParty>`,
      }),
    );

    expect(parsed.sender.name).toBe("Invoice Processing Service");
    expect(parsed.seller).toEqual({
      name: "Seller Company",
      partyIdentifier: { scheme: "0208", identifier: "0598726857" },
    });
    expect(parsed.buyer).toEqual({
      name: "Buyer Company",
      partyIdentifier: { scheme: null, identifier: "BUYER-12" },
    });
  });

  it("is found by its own number and by the number of the invoice it answers", () => {
    const parsed = parseInvoiceResponseFromXML(invoiceResponseXml());

    expect(invoiceResponseDocumentType.extractDocumentNumber(parsed)).toBe("RESPONSE-7");
    expect(invoiceResponseDocumentType.extractSearchableText(parsed)).toContain("INV-2026-0042");
    expect(invoiceResponseDocumentType.extractCounterparties(parsed)).toEqual({
      senderName: "Buyer Company",
      receiverName: "Seller Company",
    });
  });

  it("renders the status, the invoice and the clarifications", async () => {
    const parsed = parseInvoiceResponseFromXML(
      invoiceResponseXml({
        responseCode: "RE",
        response: `
      <cac:Status>
        <cbc:StatusReasonCode listID="OPStatusAction">NIN</cbc:StatusReasonCode>
        <cbc:StatusReason>Please send a corrected invoice.</cbc:StatusReason>
      </cac:Status>`,
      }),
    );
    const html = await renderInvoiceResponse(parsed, { format: "html" }, {
      documentId: "doc_1",
      type: "invoiceResponse",
      documentTypeTitle: "Invoice Response",
    });

    expect(html).toContain("Rejected");
    expect(html).toContain("INV-2026-0042");
    expect(html).toContain("Issue new invoice");
    expect(html).toContain("Please send a corrected invoice.");
  });

  it("names the answered document by its type code", async () => {
    const render = (documentTypeCode: string) =>
      renderInvoiceResponse(
        parseInvoiceResponseFromXML(invoiceResponseXml({ documentTypeCode })),
        { format: "html" },
        { documentId: "doc_1", type: "invoiceResponse", documentTypeTitle: "Invoice Response" },
      );

    expect(await render("380")).not.toContain("Credit note");
    expect(await render("381")).toContain("Credit note");
    expect(await render("396")).toContain("Credit note");
  });

  it("is announced by the number of the invoice it answers", () => {
    const parsed = parseInvoiceResponseFromXML(invoiceResponseXml());

    expect(invoiceResponseDocumentType.email!.extractDocumentDetails(parsed)).toMatchObject({
      documentNumber: "INV-2026-0042",
      senderName: "Buyer Company",
      receiverName: "Seller Company",
    });
  });
});

describe("receiving an invoice response", () => {
  it("stores it typed and parsed", async () => {
    const xml = invoiceResponseXml({ responseCode: "IP" });
    const received = await prepareIncomingDocument({
      body: xml,
      contentType: "application/xml",
      docTypeId: peppolUblInvoiceResponseFormat.docTypeId,
      processId: PROCESS_ID,
      company,
      senderId: BUYER_ADDRESS,
    });

    expect(received.type).toBe("invoiceResponse");
    expect(received.parsedDocument).toMatchObject({
      id: "RESPONSE-7",
      responseCode: "IP",
      documentReference: { id: "INV-2026-0042" },
    });
    expect(received.xmlDocument).toBe(xml);
  });

  it("is registered for under the name it always had", () => {
    expect(resolveDocTypeId("invoiceResponse")).toBe(
      peppolUblInvoiceResponseFormat.docTypeId,
    );
  });
});

describe("sending an invoice response", () => {
  it("writes the document from JSON, with the addresses of the transmission", async () => {
    const request = sendRequest({
      responseCode: "UQ",
      clarifications: [
        {
          type: "reason",
          code: "REF",
          conditions: [{ attributeId: "BT-13", description: "PO-7781" }],
        },
        { type: "action", code: "PIN" },
      ],
    });
    expect(request.success).toBe(true);

    const prepared = await prepareJsonDocument({
      input: request.data as any,
      company: company as any,
      senderAddress: BUYER_ADDRESS,
      recipientAddress: SELLER_ADDRESS,
      documentId: "doc_invoice_response",
      isPlayground: false,
      recipientCapabilities: null,
    });

    expect(prepared.type).toBe("invoiceResponse");
    expect(prepared.docTypeId).toBe(peppolUblInvoiceResponseFormat.docTypeId);
    expect(prepared.processId).toBe(PROCESS_ID);
    expect(prepared.xml).toContain(`<cbc:ProfileID>${PROCESS_ID}</cbc:ProfileID>`);
    expect(prepared.xml).toContain('<cbc:StatusReasonCode listID="OPStatusReason">REF</cbc:StatusReasonCode>');
    expect(prepared.xml).toContain('<cbc:StatusReasonCode listID="OPStatusAction">PIN</cbc:StatusReasonCode>');
    expect(prepared.parsed).toMatchObject({
      responseCode: "UQ",
      documentReference: { id: "INV-2026-0042", documentTypeCode: "380" },
      sender: {
        name: "Buyer Company",
        electronicAddress: { scheme: "0208", identifier: "0428643097" },
      },
      receiver: {
        name: "Seller Company",
        electronicAddress: { scheme: "0208", identifier: "0598726857" },
      },
    });
    expect(prepared.parsed.id).toBeTruthy();
    expect(prepared.parsed.issueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("types an invoice response sent as XML", () => {
    const prepared = prepareXmlDocument({
      documentType: "xml",
      recipient: SELLER_ADDRESS,
      document: invoiceResponseXml({ responseCode: "AB" }),
    } as any);

    expect(prepared.type).toBe("invoiceResponse");
    expect(prepared.docTypeId).toBe(peppolUblInvoiceResponseFormat.docTypeId);
    expect(prepared.processId).toBe(PROCESS_ID);
    expect(prepared.parsed).toMatchObject({ id: "RESPONSE-7", responseCode: "AB" });
  });

  it("sends XML over the process the document declares", () => {
    const prepare = (profileId?: string, processId?: string) =>
      prepareXmlDocument({
        documentType: "xml",
        recipient: SELLER_ADDRESS,
        document: invoiceResponseXml({ profileId }),
        processId,
      } as any).processId;

    expect(prepare(BILLING_WITH_RESPONSE)).toBe(BILLING_WITH_RESPONSE);
    expect(prepare(BILLING_WITH_RESPONSE, BILLING_WITH_RESPONSE)).toBe(BILLING_WITH_RESPONSE);
    expect(prepare()).toBe(PROCESS_ID);
  });

  it("writes the Billing with Response profile when asked to send over that process", async () => {
    const request = sendDocumentSchema.parse({
      recipient: SELLER_ADDRESS,
      documentType: "invoiceResponse",
      processId: BILLING_WITH_RESPONSE,
      document: {
        responseCode: "AP",
        documentReference: { id: "INV-2026-0042", documentTypeCode: "380" },
        receiver: { name: "Seller Company" },
      },
    });
    const prepared = await prepareJsonDocument({
      input: request as any,
      company: company as any,
      senderAddress: BUYER_ADDRESS,
      recipientAddress: SELLER_ADDRESS,
      documentId: "doc_invoice_response",
      isPlayground: false,
      recipientCapabilities: null,
    });

    expect(prepared.processId).toBe(BILLING_WITH_RESPONSE);
    expect(prepared.xml).toContain(`<cbc:ProfileID>${BILLING_WITH_RESPONSE}</cbc:ProfileID>`);
  });

  it("refuses a time or a type code that is not one", () => {
    expect(Object.keys(issues(sendRequest({ issueTime: "lunchtime" })))).toEqual([
      "document.issueTime",
    ]);
    expect(sendRequest({ issueTime: "13:34:32" }).success).toBe(true);
    expect(sendRequest({ issueTime: "13:34:32+01:00" }).success).toBe(true);
    expect(
      Object.keys(issues(sendRequest({ documentReference: { id: "INV-1", documentTypeCode: "invoice" } }))),
    ).toEqual(["document.documentReference.documentTypeCode"]);
  });

  it("needs the invoice it answers and the party it goes to", () => {
    const result = sendDocumentSchema.safeParse({
      recipient: SELLER_ADDRESS,
      documentType: "invoiceResponse",
      document: { responseCode: "AP" },
    });

    expect(Object.keys(issues(result))).toEqual([
      "document.documentReference",
      "document.receiver",
    ]);
  });

  it("refuses a query, a conditional acceptance or a rejection without a clarification", () => {
    for (const responseCode of ["UQ", "CA", "RE"]) {
      expect(issues(sendRequest({ responseCode }))).toEqual({
        "document.clarifications": `The status ${responseCode} needs at least one clarification with a reason or action code.`,
      });
    }
    for (const responseCode of ["AB", "IP", "AP", "PD"]) {
      expect(sendRequest({ responseCode }).success).toBe(true);
    }
  });

  it("refuses a partial payment on a status other than paid", () => {
    const clarifications = [
      { type: "reason", code: "PPD", description: "400.00 EUR of 1000.00 EUR was paid." },
    ];

    expect(issues(sendRequest({ responseCode: "AP", clarifications }))).toEqual({
      "document.clarifications.0.code":
        "The reason PPD (partially paid) is only allowed with the status PD.",
    });
    expect(sendRequest({ responseCode: "PD", clarifications }).success).toBe(true);
  });

  it("refuses a partial payment or the code other without a description", () => {
    expect(
      issues(sendRequest({ responseCode: "PD", clarifications: [{ type: "reason", code: "PPD" }] })),
    ).toEqual({
      "document.clarifications.0.description":
        "The reason PPD (partially paid) needs a description.",
    });
    expect(
      issues(sendRequest({ responseCode: "RE", clarifications: [{ type: "action", code: "OTH", description: " " }] })),
    ).toEqual({
      "document.clarifications.0.description": "The code OTH (other) needs a description.",
    });
  });

  it("refuses a code that belongs to the other list", () => {
    const result = sendRequest({
      responseCode: "RE",
      clarifications: [{ type: "action", code: "REF" }],
    });

    expect(Object.keys(issues(result))).toEqual(["document.clarifications.0.code"]);
  });
});
