import { documentRenderContext } from "@peppol/utils/document-render-context";
import { resolveDocumentLanguage } from "@peppol/data/document-language";
import type { PublicTransmittedDocument } from "@peppol/data/transmitted-documents";
import type { DocumentLanguage } from "@peppol/utils/document-language";
import { storedGeneratedPdf } from "@peppol/utils/generated-pdf";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";

/**
 * The type that renders a stored row, or why the row can't be rendered: its
 * type has no layout, or it isn't a billing document and has no parsed form.
 */
function storedDocumentRenderer(
  document: Pick<PublicTransmittedDocument, "parsed" | "type">,
) {
  const documentType = getDocumentType(document.type);
  if (!documentType) {
    return { error: `Document type ${document.type} cannot be rendered` };
  }
  if (!document.parsed && documentType.class !== "billing") {
    const label = documentType.class === "reporting"
      ? "French report"
      : documentType.translatableTitle;
    return { error: `${label} document missing parsed data` };
  }
  return { documentType };
}

/**
 * Whether `renderDocumentHtml` and `renderDocumentPdf` can render a stored row,
 * for callers that hand out a rendering before they make it.
 */
export function canRenderStoredDocument(
  document: Pick<PublicTransmittedDocument, "parsed" | "type">,
): boolean {
  return !("error" in storedDocumentRenderer(document));
}

/**
 * Renders a stored row by unwrapping it into the parsed-form renderer its type
 * belongs to. The layouts themselves are in document-renderer.
 */
async function renderStoredDocument<F extends "html" | "pdf">(
  document: PublicTransmittedDocument,
  options: { format: F; pdfa?: boolean; language?: DocumentLanguage },
): Promise<F extends "pdf" ? Buffer : string> {
  const renderer = storedDocumentRenderer(document);
  if ("error" in renderer) {
    throw new Error(renderer.error);
  }
  const { language: requested, ...format } = options;
  const language = await resolveDocumentLanguage({
    requested,
    stored: document.language,
    teamId: document.teamId,
  });
  return renderer.documentType.render(
    document.parsed as never,
    format,
    await documentRenderContext(document.id, language),
  );
}

/** Renders a stored row in `language`, else in the language `resolveDocumentLanguage` finds for it. */
export async function renderDocumentHtml(
  document: PublicTransmittedDocument,
  options: { language?: DocumentLanguage } = {},
): Promise<string> {
  return renderStoredDocument(document, { format: "html", language: options.language });
}

/**
 * A stored row as a PDF: the one generated when it was sent, or else a new rendering, as
 * `renderDocumentHtml` makes. It is also rendered anew in a `language` the generated one isn't in, and
 * for `builtInLayout`, since the generated one can have a layout of the sender's own.
 */
export async function renderDocumentPdf(
  document: PublicTransmittedDocument,
  options: { pdfa?: boolean; language?: DocumentLanguage; builtInLayout?: boolean } = {},
): Promise<Buffer> {
  const generated = options.pdfa || options.builtInLayout ? null : await storedGeneratedPdf(document, options.language);
  return generated ?? renderStoredDocument(document, {
    format: "pdf",
    language: options.language,
    pdfa: options.pdfa,
  });
}
