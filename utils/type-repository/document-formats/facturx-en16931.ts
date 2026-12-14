import { embedZugferd } from "@peppol/data/factur-x/client";
import { findFirstEmbeddedPdfAttachment } from "@peppol/utils/pdf-attachment-helper";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import { UserFacingError } from "@peppol/utils/util";
import { ciiD22bEn16931Codec as cii } from "@peppol/utils/type-repository/document-formats/cii-d22b-en16931";
import { facturXContainer } from "@peppol/utils/type-repository/document-formats/facturx-container";
import type { DocumentCodec } from "@peppol/utils/type-repository/document-formats/types";

export function splitFacturXAttachments(files: Attachment[] | null | undefined) {
  const layout = findFirstEmbeddedPdfAttachment(files);
  return { layout, attachments: (files ?? []).filter((item) => item !== layout) };
}

const codecId = "facturx-en16931";

export const facturXEn16931Codec: DocumentCodec<typeof cii.supportedDocumentTypes> = {
  key: codecId,
  translatableTitle: "ZUGFeRD / Factur-X EN 16931",
  supportedDocumentTypes: cii.supportedDocumentTypes,
  validationProfile: "de-zugferd-en16931",
  acceptsEmailEndpoint: cii.acceptsEmailEndpoint,
  encode: (document, context) => {
    const { attachments } = splitFacturXAttachments(document.attachments);
    return cii.encode({ ...document, attachments }, context);
  },
  decode: cii.decode,
  detectDocumentType: cii.detectDocumentType,
  container: facturXContainer(async ({ xmlDocument, pdf }) => {
    const result = await embedZugferd(xmlDocument, pdf.content);
    if (!result) throw new UserFacingError("The PDF layout failed PDF/A-3 verification.");
    return result;
  }),
};
