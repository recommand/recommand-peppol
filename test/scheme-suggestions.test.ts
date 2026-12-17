import { describe, expect, it } from "bun:test";
import { suggestSchemes, suggestVatAddresses } from "../utils/identifiers/scheme-suggestions";

const addresses = (number: string, preferredCountries?: string[]) =>
  suggestSchemes(number, { preferredCountries }).map((suggestion) => suggestion.address);

describe("suggestSchemes", () => {
  it("suggests a Belgian enterprise number on 0208 and as a VAT number on 9925", () => {
    const [enterprise, vat] = suggestSchemes("0123456749");
    expect(enterprise).toEqual({
      address: "0208:0123456749",
      scheme: "0208",
      kind: "enterprise-number",
      country: "BE",
      checkDigits: "fit",
    });
    expect(vat).toMatchObject({ address: "9925:BE0123456749", kind: "vat-number", country: "BE", checkDigits: "fit" });
  });

  it("does not confirm a number whose check digits do not fit", () => {
    const belgian = suggestSchemes("0123456748").filter((suggestion) => suggestion.country === "BE");
    expect(belgian).toEqual([]);
  });

  it("lists numbers that only match in length after those whose check digits fit", () => {
    const suggestions = suggestSchemes("12345678");
    expect(suggestions.map((suggestion) => [suggestion.country, suggestion.checkDigits])).toEqual([
      ["EE", "fit"],
      ["NL", "none"],
    ]);
  });

  it("puts preferred countries first within the same confidence", () => {
    expect(addresses("12345678", ["NL"])).toEqual(["0191:12345678", "0106:12345678"]);
    const unconfirmed = suggestSchemes("912345678", { preferredCountries: ["PT"] });
    expect(unconfirmed[0].country).toBe("PT");
  });

  it("suggests a GLN for 13 digits with a valid check digit", () => {
    expect(suggestSchemes("5412345000013")).toEqual([
      { address: "0088:5412345000013", scheme: "0088", kind: "gln", country: null, checkDigits: "fit" },
    ]);
    expect(addresses("5412345000012")).not.toContain("0088:5412345000012");
  });

  it("writes an identifier the way its scheme publishes it", () => {
    expect(addresses("123456789")).toContain("9933:123456789");
  });

  it("suggests nothing for what no country's rules accept", () => {
    expect(suggestSchemes("12345")).toEqual([]);
    expect(suggestSchemes("abc")).toEqual([]);
  });

  it("tells a number without a check digit from one whose check digit fits", () => {
    const byCountry = Object.fromEntries(suggestSchemes("12345678").map((suggestion) => [suggestion.country, suggestion.checkDigits]));
    expect(byCountry).toEqual({ EE: "fit", NL: "none" });
  });
});

describe("suggestVatAddresses", () => {
  it("says whether a country's VAT rules check a digit or only the format", () => {
    expect(suggestVatAddresses("NL004495445B01")[0].checkDigits).toBe("none");
    expect(suggestVatAddresses("ATU13585627")[0]).toMatchObject({ address: "9914:ATU13585627", checkDigits: "fit" });
  });

  it("returns nothing for a prefix that is no country", () => {
    expect(suggestVatAddresses("XX123456")).toEqual([]);
  });
});
