import { describe, expect, it } from "bun:test";
import { xmlLineFinder } from "../components/network-tools/xml-lines";

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:cac" xmlns:cbc="urn:cbc">
  <!-- <cac:TaxTotal> in a comment does not count -->
  <cbc:ID>INV-1</cbc:ID>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="EUR">21.00</cbc:TaxAmount>
  </cac:TaxTotal>
  <cac:InvoiceLine>
    <cbc:ID>1</cbc:ID>
  </cac:InvoiceLine>
  <cac:InvoiceLine>
    <cbc:ID>2</cbc:ID>
    <cbc:Note/>
  </cac:InvoiceLine>
</Invoice>`;

describe("xmlLineFinder", () => {
  const lineOf = xmlLineFinder(xml);

  it("finds elements by prefixed XPath", () => {
    expect(lineOf("/:Invoice[1]")).toBe(2);
    expect(lineOf("/:Invoice[1]/cac:TaxTotal[1]/cbc:TaxAmount[1]")).toBe(7);
  });

  it("matches on local names, whatever the prefix", () => {
    expect(lineOf("/*:Invoice[namespace-uri()='urn:x'][1]/*:TaxTotal[namespace-uri()='urn:cac'][1]")).toBe(6);
  });

  it("tells repeated siblings apart by position", () => {
    expect(lineOf("/Invoice[1]/InvoiceLine[2]/ID[1]")).toBe(13);
    expect(lineOf("/Invoice[1]/InvoiceLine[2]/Note[1]")).toBe(14);
  });

  it("falls back to the deepest element it can find", () => {
    expect(lineOf("/Invoice[1]/InvoiceLine[1]/Price[1]/@currencyID")).toBe(9);
    expect(lineOf("/Other[1]")).toBeNull();
    expect(lineOf(null)).toBeNull();
  });
});
