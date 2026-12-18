import { describe, expect, it } from "bun:test";
import type { Company } from "@peppol/data/companies";
import {
  buildInvoiceResponse,
  buildMessageLevelResponse,
  buildSampleDocument,
} from "../data/playground/sample-documents";
import { buildOutgoingDocumentDeliveries } from "../data/outgoing-document-row";
import { parseMessageLevelResponseFromXML } from "../utils/parsing/message-level-response/from-xml";
import { peppolUblBis3InvoiceCodec } from "../utils/type-repository/document-codecs/ubl/peppol-bis-billing-invoice";
import { peppolUblBis3CreditnoteCodec } from "../utils/type-repository/document-codecs/ubl/peppol-bis-billing-creditnote";
import { peppolUblInvoiceResponseCodec } from "../utils/type-repository/document-codecs/ubl/peppol-bis-invoice-response";
import { detectPeppolCodec } from "../utils/type-repository/peppol";

// The documents a playground simulation delivers are written by the same writers as
// real ones, so the receiving side reads them as it reads documents from the network.

const buyer = {
  name: "Playground Bakery BV",
  address: "Bakkerstraat 1",
  city: "Gent",
  postalCode: "9000",
  country: "BE",
  vatNumber: "BE0999000030",
} as Company;

const addresses = { senderId: "0208:0750000040", receiverId: "0208:0999000030" };

describe("sample documents", () => {
  it("are a Peppol BIS invoice from the counterparty to the company", () => {
    const built = buildSampleDocument("invoice", { ...addresses, buyer });
    expect(detectPeppolCodec(built.xml)?.key).toBe(peppolUblBis3InvoiceCodec.key);
    const invoice = peppolUblBis3InvoiceCodec.decode(built.xml) as any;
    expect(invoice.seller.vatNumber).toBe("BE0750000040");
    expect(invoice.buyer.name).toBe("Playground Bakery BV");
    expect(invoice.lines).toHaveLength(3);
  });

  it("give the seller a VAT number when its address carries none", () => {
    const built = buildSampleDocument("invoice", { ...addresses, senderId: "0088:5790000435975", buyer });
    const invoice = peppolUblBis3InvoiceCodec.decode(built.xml) as any;
    expect(invoice.seller.vatNumber).toBe("BE0750000040");
  });

  it("are a Peppol BIS credit note when asked for one", () => {
    const built = buildSampleDocument("creditNote", { ...addresses, buyer });
    expect(detectPeppolCodec(built.xml)?.key).toBe(peppolUblBis3CreditnoteCodec.key);
  });
});

describe("a simulated message level response", () => {
  const envelope = { senderId: "0208:0478221975", receiverId: "0208:0999000030", envelopeId: "env-1" };

  it("states the broken rules of a rejection, and still reads as the MLR it is", () => {
    const built = buildMessageLevelResponse({
      ...envelope,
      responseCode: "RE",
      lineResponses: [{ ruleCode: "BR-CO-15", description: "Totals do not add up." }],
    });
    expect(built.xml).toContain("<cbc:Description>[BR-CO-15] Totals do not add up.</cbc:Description>");
    expect(built.xml).toContain("<cbc:StatusReasonCode>BV</cbc:StatusReasonCode>");
    expect(parseMessageLevelResponseFromXML(built.xml)).toMatchObject({ responseCode: "RE", envelopeId: "env-1" });
  });

  it("leaves the rules out of an acceptance", () => {
    const built = buildMessageLevelResponse({
      ...envelope,
      responseCode: "AP",
      lineResponses: [{ ruleCode: "BR-CO-15", description: "Totals do not add up." }],
    });
    expect(built.xml).not.toContain("LineResponse");
  });
});

describe("a simulated Invoice Response", () => {
  it("answers the invoice by its number, from the buyer to the seller", () => {
    const built = buildInvoiceResponse({
      senderId: "0208:0478221975",
      receiverId: "0208:0999000030",
      buyerName: "Atelier Verbeke BV",
      sellerName: "Playground Bakery BV",
      documentReference: { id: "PB-2026-001", issueDate: "2026-12-18", documentTypeCode: "380" },
      status: "rejected",
      clarifications: [{ type: "reason", code: "references_incorrect" }],
    });
    const response = peppolUblInvoiceResponseCodec.decode(built.xml) as any;
    expect(response.status).toBe("rejected");
    expect(response.documentReference.id).toBe("PB-2026-001");
    expect(response.sender.name).toBe("Atelier Verbeke BV");
    expect(response.clarifications[0]).toMatchObject({ type: "reason", code: "references_incorrect" });
  });
});

describe("a playground send whose outcome a simulation decides", () => {
  it("is recorded as a pending Peppol delivery without a provider", () => {
    const [row] = buildOutgoingDocumentDeliveries({
      transmittedDocumentId: "doc_1",
      teamId: "team_1",
      company: { id: "cmp_1", accessPointProvider: "recommand-ap1" },
      document: { receiverId: "0208:0478221975" },
      delivery: {
        kind: "peppol",
        sentPeppol: true,
        emailRecipients: [],
        as4Response: null,
        simulatedOutcomePending: true,
      },
      useTestNetwork: false,
    });
    expect(row).toMatchObject({ channel: "peppol", status: "pending", provider: null });
  });
});
