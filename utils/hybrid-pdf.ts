import { embedFacturX } from "@peppol/data/factur-x/client";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import type { AnyDocumentType, RenderContext } from "@peppol/utils/type-repository/document-types/types";
import { findFirstEmbeddedPdfAttachment, renderPdfBytes } from "@peppol/utils/pdf-attachment-helper";
import { SendingFailure } from "@peppol/utils/pipelines/sending/errors";

export function splitHybridLayout(attachments: Attachment[] | null | undefined) {
  const layout = findFirstEmbeddedPdfAttachment(attachments);
  return { layout, attachments: (attachments ?? []).filter((item) => item !== layout) };
}

export async function buildHybridPdf(options: {
  xmlDocument: string;
  layout: Attachment | null;
  context: RenderContext;
  type: AnyDocumentType;
  parsed: unknown;
}) {
  const { xmlDocument, layout, context, type, parsed } = options;
  if (layout?.embeddedDocument) {
    const pdf = await embedFacturX(xmlDocument, Buffer.from(layout.embeddedDocument, "base64"));
    if (pdf) return { pdf, warnings: [] };
  }

  const rendered = await renderPdfBytes(context, type, parsed);
  const pdf = await embedFacturX(xmlDocument, rendered);
  if (!pdf) {
    throw new SendingFailure("The generated PDF failed PDF/A-3 verification.", 422, {
      outcomeUnknown: false,
    });
  }
  const warnings = layout
    ? ["The supplied PDF could not be used. The generated layout was used instead."]
    : [];
  return { pdf, warnings, rendered };
}
