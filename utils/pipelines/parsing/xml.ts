import { SaxesParser } from "saxes";
import { ParseFailure } from "@peppol/utils/pipelines/parsing/errors";

const MAX_DEPTH = 128;
const MAX_ELEMENTS = 250_000;

const namespaces = new Map([
  ["Invoice", "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"],
  ["CreditNote", "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"],
  ["CrossIndustryInvoice", "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"],
  ["CrossIndustryDocument", "urn:ferd:CrossIndustryDocument:invoice:1p0"],
]);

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
    const cii = root === "CrossIndustryInvoice";
    return {
      xml,
      cii,
      supported:
        cii ||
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
