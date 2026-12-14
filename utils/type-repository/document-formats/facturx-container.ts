import { extractFacturXDocument, type generateFacturXDocument } from "@peppol/data/factur-x/client";
import { findFirstEmbeddedPdfAttachment } from "@peppol/utils/pdf-attachment-helper";
import { UserFacingError } from "@peppol/utils/util";
import type { Invoice } from "@peppol/utils/parsing/invoice/schemas";
import type { CreditNote } from "@peppol/utils/parsing/creditnote/schemas";
import type { DocumentContainer } from "@peppol/utils/type-repository/document-formats/types";

export function facturXContainer(
  embed: typeof generateFacturXDocument,
): DocumentContainer<Invoice | CreditNote> {
  return {
    contentType: "application/pdf",
    containerFormat: "pdf",
    requiresPdfA: true,

    wrap: async ({ xmlDocument, sourceDocument: document }) => {
      const basePdfAttachment = findFirstEmbeddedPdfAttachment(document.attachments);
      if (!basePdfAttachment) {
        const label = "creditNoteNumber" in document ? "credit note" : "invoice";
        throw new UserFacingError(
          `Factur-X ${label} sending requires an embedded PDF attachment or enabled PDF generation.`,
        );
      }

      return embed({
        xmlDocument,
        pdf: {
          filename: basePdfAttachment.filename,
          mimeCode: basePdfAttachment.mimeCode,
          content: Buffer.from(basePdfAttachment.embeddedDocument!, "base64"),
        },
      });
    },

    unwrap: async (payload) => {
      const { xmlDocument } = await extractFacturXDocument({
        pdf: {
          content: payload,
          mimeCode: "application/pdf",
        },
      });
      return xmlDocument;
    },
  };
}
