import { describe, expect, it } from "bun:test";
import { zodValidIsoIcdSchemeIdentifiers } from "../utils/iso-icd-scheme-identifiers";
import { partyElectronicAddress } from "../utils/identifiers/electronic-address";
import { invoiceSchema, sendInvoiceSchema } from "../utils/parsing/invoice/schemas";
import { creditNoteSchema, sendCreditNoteSchema } from "../utils/parsing/creditnote/schemas";

describe("Peppol code lists", () => {
  it("keeps withdrawn currencies readable on existing documents", () => {
    for (const currency of ["ANG", "BGN"]) {
      for (const schema of [invoiceSchema, creditNoteSchema]) {
        expect(schema.shape.currency.safeParse(currency).success).toBe(true);
      }
    }
    for (const schema of [sendInvoiceSchema, sendCreditNoteSchema]) {
      for (const currency of ["ANG", "BGN"]) {
        expect(schema.shape.currency.safeParse(currency).success).toBe(false);
      }
      for (const currency of ["CNH", "XCG"]) {
        expect(schema.shape.currency.safeParse(currency).success).toBe(true);
      }
    }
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
