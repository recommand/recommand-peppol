import { describe, expect, it } from "bun:test";
import { outcomeHints } from "../components/network-tools/outcome-hints";

const INVOICE =
  "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1";
const INVOICE_RESPONSE =
  "urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2::ApplicationResponse##urn:fdc:peppol.eu:poacc:trns:invoice_response:3::2.1";
const MLR = "urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2::ApplicationResponse##urn:fdc:peppol.eu:poacc:trns:mlr:3::2.1";

describe("outcomeHints", () => {
  it("recognises a participant registered only for responses", () => {
    expect(outcomeHints("0208:0123456789", "receives", [INVOICE_RESPONSE, MLR])).toEqual([{ kind: "responses-only" }]);
    expect(outcomeHints("0208:0123456789", "receives", [INVOICE, INVOICE_RESPONSE])).toEqual([]);
    expect(outcomeHints("0208:0123456789", "receives", [])).toEqual([]);
  });

  it("points to the same number's other addresses when an address is not registered", () => {
    const [enterprise] = outcomeHints("0208:0716687270", "not-registered", []);
    expect(enterprise).toMatchObject({ kind: "not-registered-here", enterpriseNumber: true });
    if (enterprise?.kind !== "not-registered-here") return;
    expect(enterprise.otherAddresses.map((suggestion) => suggestion.address)).toEqual(["9925:BE0716687270"]);

    const [vat] = outcomeHints("9925:BE0716687270", "not-registered", []);
    if (vat?.kind !== "not-registered-here") throw new Error("expected a hint");
    expect(vat.otherAddresses.map((suggestion) => suggestion.address)).toEqual(["0208:0716687270"]);
    expect(vat.enterpriseNumber).toBe(false);

    expect(outcomeHints("0208:0716687270", "smp-error", [])).toEqual([]);
    expect(outcomeHints("0088:5412345000013", "not-registered", [])).toEqual([]);
  });

  it("recognises a VAT number without its country prefix", () => {
    expect(outcomeHints("9925:0723941187", "not-registered", [])).toEqual([
      { kind: "vat-without-prefix", corrected: "9925:BE0723941187" },
    ]);
    expect(outcomeHints("9925:12345", "not-registered", [])).toEqual([{ kind: "vat-without-prefix", corrected: null }]);
    expect(outcomeHints("9925:BE0723941187", "not-registered", []).map((hint) => hint.kind)).not.toContain("vat-without-prefix");
  });
});
