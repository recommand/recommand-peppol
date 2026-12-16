import { describe, expect, it } from "bun:test";
import { invoiceSchema, sendInvoiceSchema, type Invoice } from "../utils/parsing/invoice/schemas";
import { creditNoteSchema, type CreditNote } from "../utils/parsing/creditnote/schemas";
import { peppolUblBis3InvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-billing-invoice";
import { peppolUblBis3CreditnoteCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-billing-creditnote";
import { peppolUblSelfbillingInvoiceCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-self-billing-invoice";
import { peppolUblSelfbillingCreditnoteCodec } from "@peppol/utils/type-repository/document-codecs/ubl/peppol-bis-self-billing-creditnote";
import { ciiD22bEn16931Codec } from "@peppol/utils/type-repository/document-codecs/cii/en16931";
import type { AnyCodecWithPeppolBinding } from "@peppol/utils/type-repository/document-codecs/types";
import { validateXmlDocument } from "../data/validation/client";

// The seller's tax registration identifier (BT-32), as Norway (NO-R-002) and
// Sweden (SE-R-005) use it to state the seller's registered status.

const context = {
  senderAddress: "0192:123456785",
  recipientAddress: "0208:0123456749",
  isDocumentValidationEnforced: true,
};

const norwegianSeller = {
  name: "Selger AS",
  street: "Storgata 1",
  city: "Oslo",
  postalZone: "0155",
  country: "NO",
  vatNumber: "NO123456785MVA",
  taxRegistrationId: "Foretaksregisteret",
};
const swedishSeller = {
  name: "Säljare AB",
  street: "Storgatan 1",
  city: "Stockholm",
  postalZone: "11122",
  country: "SE",
  vatNumber: "SE556677889901",
  enterpriseNumberScheme: "0007",
  enterpriseNumber: "5566778899",
  taxRegistrationId: "Godkänd för F-skatt",
};
const buyer = { name: "Buyer BV", street: "Street 2", city: "Antwerp", postalZone: "2000", country: "BE", vatNumber: "BE0123456749" };

const lines = [
  {
    name: "Consulting",
    quantity: "2",
    unitCode: "HUR",
    netPriceAmount: "100.00",
    vat: { category: "S", percentage: "25.00" },
  },
];

const invoice = (overrides: Record<string, unknown> = {}): Invoice =>
  invoiceSchema.parse({
    invoiceNumber: "INV-2026-001",
    issueDate: "2026-04-01",
    dueDate: "2026-05-01",
    seller: norwegianSeller,
    buyer,
    paymentMeans: [{ paymentMethod: "credit_transfer", reference: "INV-2026-001", iban: "NO9386011117947" }],
    lines,
    ...overrides,
  });

const creditNote = (overrides: Record<string, unknown> = {}): CreditNote =>
  creditNoteSchema.parse({
    creditNoteNumber: "CN-2026-001",
    issueDate: "2026-04-01",
    invoiceReferences: [{ id: "INV-2026-001", issueDate: "2026-04-01" }],
    seller: norwegianSeller,
    buyer,
    lines,
    ...overrides,
  });

const encode = (format: AnyCodecWithPeppolBinding, document: Invoice | CreditNote) =>
  format.encode(document as any, context);

const decode = (format: AnyCodecWithPeppolBinding, xml: string) =>
  format.decode(xml) as Invoice | CreditNote;

const cases: { title: string; format: AnyCodecWithPeppolBinding; document: (overrides?: Record<string, unknown>) => Invoice | CreditNote }[] = [
  { title: "UBL invoice", format: peppolUblBis3InvoiceCodec, document: invoice },
  { title: "UBL credit note", format: peppolUblBis3CreditnoteCodec, document: creditNote },
  { title: "UBL self-billing invoice", format: peppolUblSelfbillingInvoiceCodec, document: invoice },
  { title: "UBL self-billing credit note", format: peppolUblSelfbillingCreditnoteCodec, document: creditNote },
  { title: "CII invoice", format: ciiD22bEn16931Codec, document: invoice },
  { title: "CII credit note", format: ciiD22bEn16931Codec, document: creditNote },
];

describe("seller tax registration identifier", () => {
  for (const { title, format, document } of cases) {
    it(`is written into a ${title} next to the VAT number, read back and passes validation`, async () => {
      const xml = encode(format, document());
      const parsed = decode(format, xml);

      expect(parsed.seller.vatNumber).toBe("NO123456785MVA");
      expect(parsed.seller.taxRegistrationId).toBe("Foretaksregisteret");
      expect(parsed.buyer.vatNumber).toBe("BE0123456749");
      expect(parsed.buyer.taxRegistrationId).toBeUndefined();

      const validation = await validateXmlDocument(xml, { profile: format.validationProfile });
      expect(validation.errors).toEqual([]);
      expect(validation.result).toBe("valid");
    });
  }

  it("is where the Swedish F-tax rule looks for it", async () => {
    const swedish = (taxRegistrationId: string) =>
      encode(peppolUblBis3InvoiceCodec, invoice({
        seller: { ...swedishSeller, taxRegistrationId },
        paymentMeans: [{ paymentMethod: "credit_transfer", reference: "INV-2026-001", iban: "SE4550000000058398257466" }],
      }));

    const approved = await validateXmlDocument(swedish("Godkänd för F-skatt"));
    expect(approved.errors).toEqual([]);
    expect(approved.result).toBe("valid");

    const misstated = await validateXmlDocument(swedish("F-skatt"));
    expect(misstated.result).toBe("invalid");
    expect(misstated.errors.map((error) => error.ruleCode)).toContain("SE-R-005");
  });

  it("follows the VAT number in the UBL seller party", () => {
    const xml = encode(peppolUblBis3InvoiceCodec, invoice());
    expect(xml).toMatch(
      /<cac:PartyTaxScheme>\s*<cbc:CompanyID>NO123456785MVA<\/cbc:CompanyID>\s*<cac:TaxScheme>\s*<cbc:ID>VAT<\/cbc:ID>\s*<\/cac:TaxScheme>\s*<\/cac:PartyTaxScheme>\s*<cac:PartyTaxScheme>\s*<cbc:CompanyID>Foretaksregisteret<\/cbc:CompanyID>\s*<cac:TaxScheme>\s*<cbc:ID>TAX<\/cbc:ID>\s*<\/cac:TaxScheme>\s*<\/cac:PartyTaxScheme>\s*<cac:PartyLegalEntity>/
    );
  });

  it("follows the VAT number in the CII seller trade party", () => {
    const xml = encode(ciiD22bEn16931Codec, invoice());
    expect(xml).toMatch(
      /<ram:SpecifiedTaxRegistration>\s*<ram:ID schemeID="VA">NO123456785MVA<\/ram:ID>\s*<\/ram:SpecifiedTaxRegistration>\s*<ram:SpecifiedTaxRegistration>\s*<ram:ID schemeID="FC">Foretaksregisteret<\/ram:ID>\s*<\/ram:SpecifiedTaxRegistration>\s*<\/ram:SellerTradeParty>/
    );
  });

  it("is written without a VAT number", () => {
    const seller = { ...norwegianSeller, vatNumber: null };
    for (const format of [peppolUblBis3InvoiceCodec, ciiD22bEn16931Codec]) {
      const parsed = decode(format, encode(format, invoice({ seller })));
      expect(parsed.seller.vatNumber, format.key).toBeNull();
      expect(parsed.seller.taxRegistrationId, format.key).toBe("Foretaksregisteret");
    }
  });

  it("is left out when not given", () => {
    const seller = { ...norwegianSeller, taxRegistrationId: undefined };
    for (const [format, document] of [
      [peppolUblBis3InvoiceCodec, invoice({ seller })],
      [peppolUblBis3CreditnoteCodec, creditNote({ seller })],
      [ciiD22bEn16931Codec, invoice({ seller })],
    ] as const) {
      const xml = encode(format, document);
      expect(xml, format.key).not.toContain("Foretaksregisteret");
      expect(xml, format.key).not.toContain(">TAX<");
      expect(xml, format.key).not.toContain('schemeID="FC"');
      const parsed = decode(format, xml);
      expect(parsed.seller.vatNumber, format.key).toBe("NO123456785MVA");
      expect("taxRegistrationId" in parsed.seller, format.key).toBe(false);
    }
  });

  it("is accepted on a document to send", () => {
    const parsed = sendInvoiceSchema.parse({
      invoiceNumber: "INV-2026-002",
      seller: norwegianSeller,
      buyer,
      lines,
    });
    expect(parsed.seller?.taxRegistrationId).toBe("Foretaksregisteret");
  });

  it("is refused on the buyer when validation is enforced", () => {
    const withBuyerTaxRegistration = invoice({ buyer: { ...buyer, taxRegistrationId: "Foretaksregisteret" } });
    expect(() => encode(peppolUblBis3InvoiceCodec, withBuyerTaxRegistration)).toThrow("Only the seller");
    expect(() => encode(ciiD22bEn16931Codec, withBuyerTaxRegistration)).toThrow("Only the seller");
  });

  it("is not written on the buyer when validation is not enforced", () => {
    const withBuyerTaxRegistration = invoice({
      seller: { ...norwegianSeller, taxRegistrationId: undefined },
      buyer: { ...buyer, taxRegistrationId: "Foretaksregisteret" },
    });
    for (const format of [peppolUblBis3InvoiceCodec, ciiD22bEn16931Codec]) {
      const xml = format.encode(withBuyerTaxRegistration as any, {
        ...context,
        isDocumentValidationEnforced: false,
      });
      expect(xml, format.key).not.toContain("Foretaksregisteret");
    }
  });
});

describe("reading the tax schemes of a received party", () => {
  // Our own documents put the VAT number first; a received one need not. The
  // parties are encoded without tax schemes, and the fragments under test are
  // placed in them.
  const bare = {
    seller: { ...norwegianSeller, vatNumber: null, taxRegistrationId: undefined },
    buyer: { ...buyer, vatNumber: null },
  };

  const ublTaxScheme = (companyId: string, scheme: string | null) =>
    `<cac:PartyTaxScheme><cbc:CompanyID>${companyId}</cbc:CompanyID><cac:TaxScheme>${scheme === null ? "" : `<cbc:ID>${scheme}</cbc:ID>`}</cac:TaxScheme></cac:PartyTaxScheme>`;

  const receivedUbl = (sellerSchemes: string, buyerSchemes = "") => {
    let party = 0;
    const xml = encode(peppolUblBis3InvoiceCodec, invoice(bare)).replace(
      /<cac:PartyLegalEntity>/g,
      (match) => (party++ === 0 ? sellerSchemes : buyerSchemes) + match
    );
    return decode(peppolUblBis3InvoiceCodec, xml);
  };

  const ciiRegistration = (id: string, scheme: string | null) =>
    `<ram:SpecifiedTaxRegistration><ram:ID${scheme === null ? "" : ` schemeID="${scheme}"`}>${id}</ram:ID></ram:SpecifiedTaxRegistration>`;

  const receivedCii = (sellerRegistrations: string, buyerRegistrations = "") => {
    const xml = encode(ciiD22bEn16931Codec, invoice(bare))
      .replace("</ram:SellerTradeParty>", `${sellerRegistrations}</ram:SellerTradeParty>`)
      .replace("</ram:BuyerTradeParty>", `${buyerRegistrations}</ram:BuyerTradeParty>`);
    return decode(ciiD22bEn16931Codec, xml);
  };

  it("finds the VAT number in UBL whatever the order of the tax schemes", () => {
    const { seller } = receivedUbl(ublTaxScheme("Foretaksregisteret", "TAX") + ublTaxScheme("NO123456785MVA", "VAT"));
    expect(seller.vatNumber).toBe("NO123456785MVA");
    expect(seller.taxRegistrationId).toBe("Foretaksregisteret");
  });

  it("does not read a UBL tax registration as the VAT number", () => {
    const { seller } = receivedUbl(ublTaxScheme("Foretaksregisteret", "TAX"));
    expect(seller.vatNumber).toBeNull();
    expect(seller.taxRegistrationId).toBe("Foretaksregisteret");
  });

  it("reads a UBL tax scheme without an ID, or with spaces around VAT, as VAT", () => {
    expect(receivedUbl(ublTaxScheme("NO123456785MVA", null)).seller.vatNumber).toBe("NO123456785MVA");
    expect(receivedUbl(ublTaxScheme("NO123456785MVA", " VAT ")).seller.vatNumber).toBe("NO123456785MVA");
  });

  it("finds the VAT number in CII whatever the order of the registrations", () => {
    const { seller } = receivedCii(ciiRegistration("Foretaksregisteret", "FC") + ciiRegistration("NO123456785MVA", "VA"));
    expect(seller.vatNumber).toBe("NO123456785MVA");
    expect(seller.taxRegistrationId).toBe("Foretaksregisteret");
  });

  it("does not read a CII tax number as the VAT number", () => {
    const { seller } = receivedCii(ciiRegistration("Foretaksregisteret", "FC"));
    expect(seller.vatNumber).toBeNull();
    expect(seller.taxRegistrationId).toBe("Foretaksregisteret");
  });

  it("reads a CII registration without a scheme as VAT", () => {
    expect(receivedCii(ciiRegistration("NO123456785MVA", null)).seller.vatNumber).toBe("NO123456785MVA");
  });

  it("reads only the VAT number of the buyer", () => {
    const ubl = receivedUbl("", ublTaxScheme("BE0123456749", "VAT") + ublTaxScheme("12/345/67890", "TAX")).buyer;
    expect(ubl.vatNumber).toBe("BE0123456749");
    expect("taxRegistrationId" in ubl).toBe(false);

    const cii = receivedCii("", ciiRegistration("12/345/67890", "FC")).buyer;
    expect(cii.vatNumber).toBeNull();
    expect("taxRegistrationId" in cii).toBe(false);
  });
});
