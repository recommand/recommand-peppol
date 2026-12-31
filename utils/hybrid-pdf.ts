import { embedFacturX } from "@peppol/data/factur-x/client";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import type { AnyDocumentType, RenderContext } from "@peppol/utils/type-repository/document-types/types";
import { TEMPLATE_NOT_USED_WARNING } from "@peppol/utils/parsing/send-document";
import { findFirstEmbeddedPdfAttachment, renderPdfBytes } from "@peppol/utils/pdf-attachment-helper";
import { SendingFailure } from "@peppol/utils/pipelines/sending/errors";

export function splitHybridLayout(attachments: Attachment[] | null | undefined) {
  const layout = findFirstEmbeddedPdfAttachment(attachments);
  return { layout, attachments: (attachments ?? []).filter((item) => item !== layout) };
}

const TEMPLATE_NOT_PDFA =
  "The PDF made from this template can't be converted to PDF/A-3, which a Factur-X / ZUGFeRD file has to be.";

export async function buildHybridPdf(options: {
  xmlDocument: string;
  layout: Attachment | null;
  /** Whether `layout` is the PDF made from the sender's template, which no other layout may replace. */
  layoutFromTemplate?: boolean;
  /** The sender's own template, for when there is no usable `layout`. */
  template?: string;
  context: RenderContext;
  type: AnyDocumentType;
  parsed: unknown;
}) {
  const { xmlDocument, layout, layoutFromTemplate, template, context, type, parsed } = options;
  if (layout?.embeddedDocument) {
    const pdf = await embedFacturX(xmlDocument, Buffer.from(layout.embeddedDocument, "base64"));
    if (pdf) return { pdf, warnings: template === undefined ? [] : [TEMPLATE_NOT_USED_WARNING] };
    if (layoutFromTemplate) {
      throw new SendingFailure(TEMPLATE_NOT_PDFA, 422, { outcomeUnknown: false });
    }
  }

  const rendered = await renderPdfBytes(context, type, parsed, template);
  const pdf = await embedFacturX(xmlDocument, rendered);
  if (!pdf && template !== undefined) {
    throw new SendingFailure({ "pdfGeneration.template": [TEMPLATE_NOT_PDFA] }, 400, { outcomeUnknown: false });
  }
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
