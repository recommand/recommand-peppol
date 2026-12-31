import { fallbackT, type TranslationFunction } from "@core/lib/translations";
import { createServerT } from "@core/lib/translations-server";
import { DEFAULT_DOCUMENT_LANGUAGE, type DocumentLanguage } from "@peppol/utils/document-language";
import type { RenderContext } from "@peppol/utils/type-repository/document-types/types";

/** The translations of a document language, or English ones when they can't be loaded. */
export async function getDocumentT(
  language: DocumentLanguage,
): Promise<{ language: DocumentLanguage; t: TranslationFunction }> {
  try {
    return { language, t: await createServerT(language) };
  } catch (error) {
    console.error(`Failed to load translations for language ${language}:`, error);
    return { language: DEFAULT_DOCUMENT_LANGUAGE, t: fallbackT };
  }
}

/** What a document type needs to render a document in `language`. */
export const documentRenderContext = async (
  documentId: string,
  language: DocumentLanguage,
): Promise<RenderContext> => ({ documentId, ...(await getDocumentT(language)) });
