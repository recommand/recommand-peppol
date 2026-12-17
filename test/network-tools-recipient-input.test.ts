import { describe, expect, it } from "bun:test";
import { parseRecipientInput } from "@peppol/components/network-tools/recipient-input";

const addresses = (value: string) => {
  const parsed = parseRecipientInput(value);
  return parsed.kind === "choose" ? parsed.suggestions.map((suggestion) => suggestion.address) : [];
};

describe("parseRecipientInput", () => {
  it("checks a Peppol ID as typed", () => {
    expect(parseRecipientInput(" 0208:0801123987 ")).toEqual({
      kind: "address",
      address: "0208:0801123987",
      from: "peppol-id",
    });
  });

  it("drops the participant identifier scheme an SMP writes in front of an ID", () => {
    expect(parseRecipientInput("iso6523-actorid-upis::9925:be0801123987")).toEqual({
      kind: "address",
      address: "9925:be0801123987",
      from: "peppol-id",
    });
  });

  it("asks which address a Belgian VAT number is meant on", () => {
    const belgian = parseRecipientInput("BE 0716.687.270");
    expect(belgian).toMatchObject({ kind: "choose", number: "BE0716687270", from: "vat-number" });
    expect(addresses("be0716687270")).toEqual(["9925:BE0716687270", "0208:0716687270"]);
  });

  it("checks a VAT number with one address at once", () => {
    expect(parseRecipientInput("NL812345678B01")).toEqual({
      kind: "address",
      address: "9944:NL812345678B01",
      from: "vat-number",
    });
    expect(parseRecipientInput("FI20774740")).toEqual({ kind: "address", address: "0216:003720774740", from: "vat-number" });
  });

  it("checks a mistyped VAT number on its VAT scheme only", () => {
    expect(parseRecipientInput("BE0716687271")).toEqual({ kind: "address", address: "9925:BE0716687271", from: "vat-number" });
  });

  it("asks which address the identifiers a country builds from a VAT number are meant on", () => {
    expect(addresses("DE811907980")).toEqual(["9930:DE811907980", "0246:DE811907980"]);
  });

  it("does not guess the country of a number without a scheme or prefix", () => {
    const bare = parseRecipientInput("0123.456.749");
    expect(bare).toMatchObject({ kind: "choose", number: "0123456749", from: "bare-number" });
    expect(addresses("0123.456.749").slice(0, 2)).toEqual(["0208:0123456749", "9925:BE0123456749"]);
    expect(parseRecipientInput("12345")).toEqual({ kind: "choose", number: "12345", from: "bare-number", suggestions: [] });
  });

  it("rejects what is neither an ID nor a number", () => {
    expect(parseRecipientInput("")).toEqual({ kind: "empty" });
    expect(parseRecipientInput("Bakkerij De Vos")).toEqual({ kind: "invalid" });
    expect(parseRecipientInput("XX123456")).toEqual({ kind: "invalid" });
  });
});
