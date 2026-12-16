import { UserFacingError } from "@peppol/utils/util";
import {
  detectPeppolCodec,
  getPeppolCodecByDocTypeId,
} from "@peppol/utils/type-repository/document-formats";
import type {
  PreparedIncomingPayload,
  IncomingDocumentInput,
} from "./types";

export async function prepareIncomingPayload(
  input: IncomingDocumentInput,
): Promise<PreparedIncomingPayload> {
  const codec = getPeppolCodecByDocTypeId(input.docTypeId);
  const mimeType = input.contentType?.toLowerCase().split(";")[0].trim();

  if (codec?.container) {
    if (mimeType !== codec.container.contentType) {
      throw new UserFacingError(
        `${codec.translatableTitle} documents must be received as ${codec.container.contentType}.`,
      );
    }

    const content = Buffer.from(await new Response(input.body).arrayBuffer());
    return {
      codec,
      xmlDocument: await codec.container.unwrap(content),
      originalPayload: {
        content,
        containerFormat: codec.container.containerFormat,
      },
    };
  }

  if (mimeType && mimeType !== "application/xml") {
    throw new UserFacingError(
      "Binary payloads are only supported for document types with a registered container.",
    );
  }

  const xmlDocument = await new Response(input.body).text();
  return {
    codec: codec ?? detectPeppolCodec(xmlDocument),
    xmlDocument,
    originalPayload: null,
  };
}
