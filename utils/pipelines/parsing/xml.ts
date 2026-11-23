import { SaxesParser } from "saxes";
import { ParseFailure } from "@peppol/utils/pipelines/parsing/errors";

const MAX_DEPTH = 128;
const MAX_ELEMENTS = 250_000;

const namespaces = new Map([
  ["Invoice", "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"],
  ["CreditNote", "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"],
  ["CrossIndustryInvoice", "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"],
  ["CrossIndustryDocument", "urn:ferd:CrossIndustryDocument:invoice:1p0"],
  ["ApplicationResponse", "urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2"],
  ["Order", "urn:oasis:names:specification:ubl:schema:xsd:Order-2"],
  ["OrderResponse", "urn:oasis:names:specification:ubl:schema:xsd:OrderResponse-2"],
  ["DespatchAdvice", "urn:oasis:names:specification:ubl:schema:xsd:DespatchAdvice-2"],
  [
    "CrossDomainAcknowledgementAndResponse",
    "urn:un:unece:uncefact:data:standard:CrossDomainAcknowledgementAndResponse:100",
  ],
]);

// Roots that name their specification in a context parameter rather than in a single
// UBL CustomizationID. The format that recognises the parameter decides whether it is supported.
const contextDeclaredRoots = new Set(["CrossIndustryInvoice", "CrossDomainAcknowledgementAndResponse"]);

export function inspectXml(bytes: Uint8Array) {
  let depth = 0;
  let elements = 0;
  let root = "";
  let namespace = "";
  let customizationCount = 0;
  let customization = "";
  let inCustomization = false;
  const parser = new SaxesParser({ xmlns: true });
  parser.on("xmldecl", ({ encoding }) => {
    if (encoding && !/^utf-?8$/i.test(encoding)) throw new ParseFailure("malformed_xml");
  });
  parser.on("doctype", () => {
    throw new ParseFailure("malformed_xml");
  });
  parser.on("opentag", (tag) => {
    if (++depth > MAX_DEPTH || ++elements > MAX_ELEMENTS) throw new ParseFailure("file_too_large");
    if (depth === 1) {
      root = tag.local;
      namespace = tag.uri;
    }
    inCustomization = depth === 2 && tag.local === "CustomizationID";
    if (inCustomization) {
      customizationCount++;
      inCustomization =
        tag.uri === "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2";
    }
  });
  const readCustomization = (value: string) => {
    if (inCustomization) customization += value;
  };
  parser.on("text", readCustomization);
  parser.on("cdata", readCustomization);
  parser.on("closetag", () => {
    depth--;
    inCustomization = false;
  });
  try {
    const xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    parser.write(xml).close();
    if (namespaces.get(root) !== namespace) return null;
    return {
      xml,
      cii: root === "CrossIndustryInvoice",
      supported:
        contextDeclaredRoots.has(root) ||
        (root !== "CrossIndustryDocument" && customizationCount === 1 && !!customization.trim()),
    };
  } catch (error) {
    if (error instanceof ParseFailure) throw error;
    throw new ParseFailure("malformed_xml");
  }
}

export function looksLikeXml(bytes: Uint8Array) {
  const offset = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  for (let i = offset; i < bytes.length; i++) {
    const byte = bytes[i];
    if (byte !== 9 && byte !== 10 && byte !== 13 && byte !== 32) return byte === 0x3c;
  }
  return false;
}
