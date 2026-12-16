import { ciiD22bEn16931Codec as cii } from "@peppol/utils/type-repository/document-formats/cii-d22b-en16931";
import { facturXContainer } from "@peppol/utils/type-repository/document-formats/facturx-container";
import type { DocumentCodec } from "@peppol/utils/type-repository/document-formats/types";

const codecId = "facturx-en16931";

export const facturXEn16931Codec = {
  key: codecId,
  translatableTitle: "ZUGFeRD / Factur-X EN 16931",
  supportedDocumentTypes: cii.supportedDocumentTypes,
  validationProfile: "de-zugferd-en16931",
  acceptsEmailEndpoint: cii.acceptsEmailEndpoint,
  encode: cii.encode,
  decode: cii.decode,
  detectDocumentType: cii.detectDocumentType,
  container: facturXContainer,
} satisfies DocumentCodec<typeof cii.supportedDocumentTypes>;
