import { describe, expect, it } from "bun:test";
import { zodValidIsoIcdSchemeIdentifiers } from "../utils/iso-icd-scheme-identifiers";
import { partyElectronicAddress } from "../utils/identifiers/electronic-address";
import { invoiceSchema, sendInvoiceSchema } from "../utils/parsing/invoice/schemas";
import { creditNoteSchema, sendCreditNoteSchema } from "../utils/parsing/creditnote/schemas";
import { franceCdarCollectedAmountSchema } from "../utils/parsing/france-cdar/schemas";
import { storedFrenchB2BiInvoiceReportSchema, frenchB2BiPaymentReportSchema } from "../utils/parsing/b2bi-reporting/france";
import { frenchB2CSalesReportSchema, frenchB2CPaymentsReportSchema } from "../utils/parsing/b2c-reporting/france";

describe("Peppol code lists", () => {
  for (const currency of ["ANG", "BGN", "CNH", "XCG"]) {
    it(`accepts ${currency} on invoices and credit notes in both directions`, () => {
      for (const schema of [invoiceSchema, creditNoteSchema, sendInvoiceSchema, sendCreditNoteSchema]) {
        expect(schema.shape.currency.parse(currency)).toBe(currency);
      }
    });

    it(`reads ${currency} on French collections and stored reports`, () => {
      const amount = { amount: "-25.123456", currency, vatPercent: "5.5" };
      expect(franceCdarCollectedAmountSchema.parse(amount)).toEqual(amount);
      for (const schema of [
        storedFrenchB2BiInvoiceReportSchema, frenchB2BiPaymentReportSchema,
        frenchB2CSalesReportSchema, frenchB2CPaymentsReportSchema,
      ]) {
        expect(schema.shape.currency.parse(currency)).toBe(currency);
      }
    });
  }

  it("still rejects unknown currency codes", () => {
    expect(sendInvoiceSchema.shape.currency.safeParse("ZZZ").success).toBe(false);
    expect(sendCreditNoteSchema.shape.currency.safeParse("ZZZ").success).toBe(false);
  });

  it("accepts current ICDs and preserves the French routing suffix", () => {
    for (let code = 241; code <= 248; code++) {
      expect(zodValidIsoIcdSchemeIdentifiers.safeParse("0" + code).success).toBe(true);
    }
    expect(partyElectronicAddress({
      enterpriseNumberScheme: "0225",
      enterpriseNumber: "303265045_SITE.A",
    })).toBe("0225:303265045_SITE.A");
  });
});
