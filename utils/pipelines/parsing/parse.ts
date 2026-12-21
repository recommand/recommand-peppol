import { ZodError } from "zod";
import { XmlDecodeError } from "@peppol/utils/parsing/xml-helpers";
import { getCiiTypeCode } from "@peppol/utils/parsing/cii-d22b/type-code";
import { detectDocumentCodec } from "@peppol/utils/type-repository/document-codecs/detection";
import {
  getDocumentProfileId,
  resolveDocumentCodec,
} from "@peppol/utils/type-repository/document-profiles";
import { resolveDocumentProfile } from "@peppol/utils/type-repository/document-profiles/catalogue";
import { ParseFailure } from "@peppol/utils/pipelines/parsing/errors";
import { readDocumentSource } from "@peppol/utils/pipelines/parsing/source";

type DocumentSource = Awaited<ReturnType<typeof readDocumentSource>>;

function resolveReader({ xml, cii, kind }: DocumentSource) {
  const codec = detectDocumentCodec(xml);
  const id = codec && getDocumentProfileId(codec);
  if (!codec || !id) throw new ParseFailure("unsupported_format");
  // The standalone parse API only accepts the two CII types it can map
  // without losing the original type code. Network reception is broader.
  if (cii) {
    const code = getCiiTypeCode(xml);
    if (code !== "380" && code !== "381") throw new ParseFailure("unsupported_format");
  }
  const type = codec.detectDocumentType(xml);
  const profile = resolveDocumentProfile(id, type.key, "parse");
  if (!profile) throw new ParseFailure("unsupported_format");
  if (kind === "xml") return { type, reader: codec, format: profile.format, documentProfile: id };
  if (id !== "en16931-cii") throw new ParseFailure("unsupported_format");
  if (kind === "pdf") return { type, reader: codec, format: "pdf", documentProfile: null };

  const documentProfile = "factur-x-en16931";
  const reader = resolveDocumentCodec(documentProfile, type.key, "parse");
  if (!reader) throw new ParseFailure("unsupported_format");
  return { type, reader, format: "pdf", documentProfile };
}

export async function parseStructuredDocument(bytes: Uint8Array) {
  const source = await readDocumentSource(bytes);
  const { type, reader, format, documentProfile } = resolveReader(source);
  try {
    const document = type.documentSchema.parse(reader.decode(source.xml));
    return {
      documentType: type.key,
      documentProfile,
      format,
      document,
      xml: source.xml,
      validationProfile: reader.validationProfile,
    };
  } catch (error) {
    if (error instanceof ZodError || error instanceof XmlDecodeError) {
      throw new ParseFailure("unmappable_document");
    }
    throw error;
  }
}
