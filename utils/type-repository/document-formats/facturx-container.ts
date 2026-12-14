import { extractFacturXDocument } from "@peppol/data/factur-x/client";
import { buildHybridPdf, splitHybridLayout } from "@peppol/utils/hybrid-pdf";
import type { DocumentContainer } from "@peppol/utils/type-repository/document-formats/types";

export const facturXContainer: DocumentContainer = {
  contentType: "application/pdf",
  containerFormat: "pdf",
  requiresPdfA: true,
  splitLayout: splitHybridLayout,
  wrap: buildHybridPdf,
  unwrap: async (payload) => {
    const { xmlDocument } = await extractFacturXDocument({
      pdf: { content: payload, mimeCode: "application/pdf" },
    });
    return xmlDocument;
  },
};
