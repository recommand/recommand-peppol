import { SaxesParser } from "saxes";

const rdf = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const legacyNamespace = "urn:ferd:pdfa:CrossIndustryDocument:invoice:1p0#";
const versions = new Map([
  ["urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#", /^1\.0$/],
  ["urn:zugferd:pdfa:CrossIndustryDocument:invoice:2p0#", /^2\.\d+$/],
]);

export function readHybridMetadata(xmp: string | undefined) {
  if (!xmp) return null;
  const parser = new SaxesParser({ xmlns: true });
  const fields = new Map<string, string>();
  let namespace = "";
  let description = 0;
  let depth = 0;
  let field = "";
  let text = "";
  let conflicting = false;
  let unsupported = false;

  function record(uri: string, key: string, value: string) {
    if (uri === legacyNamespace) unsupported = true;
    if (!versions.has(uri)) return;
    if (namespace && namespace !== uri) conflicting = true;
    namespace = uri;
    value = value.trim();
    if (key === "ConformanceLevel" && value && !/^EN\s*16931$/i.test(value)) unsupported = true;
    if (fields.has(key) && fields.get(key) !== value) conflicting = true;
    fields.set(key, value);
  }

  parser.on("doctype", () => {
    throw new Error("Invalid XMP");
  });
  parser.on("opentag", (tag) => {
    depth++;
    if (tag.uri === rdf && tag.local === "Description") {
      description = depth;
      for (const attr of Object.values(tag.attributes)) record(attr.uri, attr.local, attr.value);
    } else if (
      description &&
      depth === description + 1 &&
      (versions.has(tag.uri) || tag.uri === legacyNamespace)
    ) {
      field = tag.local;
      text = "";
    }
  });
  const append = (value: string) => {
    if (field) text += value;
  };
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", (tag) => {
    if (field && depth === description + 1) {
      record(tag.uri, field, text);
      field = "";
    }
    if (depth === description) description = 0;
    depth--;
  });

  try {
    parser.write(xmp).close();
  } catch {
    return null;
  }
  if (unsupported) return "unsupported" as const;
  const filename = fields.get("DocumentFileName");
  if (
    !conflicting &&
    fields.get("ConformanceLevel") &&
    fields.get("DocumentType") === "INVOICE" &&
    filename &&
    versions.get(namespace)?.test(fields.get("Version") ?? "")
  )
    return { filename };
  return null;
}
