import { describe, expect, it } from "bun:test";
import { recipientInSearch } from "../lib/client/recipient-in-search";

describe("recipientInSearch", () => {
  it("takes a Peppol ID as typed", () => {
    expect(recipientInSearch(" 0208:0456123987 ")).toBe("0208:0456123987");
    expect(recipientInSearch("9925:BE0716687270")).toBe("9925:BE0716687270");
  });

  it("leaves out a Peppol ID that is still being typed", () => {
    expect(recipientInSearch("0208")).toBeNull();
    expect(recipientInSearch("0208:")).toBeNull();
    expect(recipientInSearch("0208:04")).toBeNull();
  });

  it("takes a VAT number with its prefix, also with separators or in lower case", () => {
    expect(recipientInSearch("BE0716687270")).toBe("BE0716687270");
    expect(recipientInSearch("be 0716.687.270")).toBe("be 0716.687.270");
  });

  it("takes a number that some country or GS1 could have given a company", () => {
    expect(recipientInSearch("0716687270")).toBe("0716687270");
    expect(recipientInSearch("0716.687.270")).toBe("0716.687.270");
    expect(recipientInSearch("5490000099008")).toBe("5490000099008");
  });

  it("leaves out other numbers, names and IDs", () => {
    for (const query of ["", "2026", "2026-001", "INV-2026-001", "INV20260001", "Noordhaven", "c_01JABCDEF", "BE07"]) {
      expect(recipientInSearch(query)).toBeNull();
    }
  });
});
