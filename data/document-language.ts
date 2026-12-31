import { getTeamLanguage } from "@core/data/teams";
import { transmittedDocuments } from "@peppol/db/schema";
import {
  DEFAULT_DOCUMENT_LANGUAGE,
  toDocumentLanguage,
  type DocumentLanguage,
} from "@peppol/utils/document-language";
import { db } from "@recommand/db";
import { eq } from "drizzle-orm";

/**
 * The language a document renders in: the one asked for, else the one kept with the document when
 * it was sent, else the language of its team. A received document has no language of its own.
 *
 * Falls back to English when the team's language can't be read or has no translations, since a
 * document in the wrong language is of more use than none.
 */
export async function resolveDocumentLanguage(options: {
  requested?: DocumentLanguage | null;
  stored?: string | null;
  teamId: string;
}): Promise<DocumentLanguage> {
  const chosen = options.requested ?? toDocumentLanguage(options.stored);
  if (chosen) return chosen;

  try {
    return toDocumentLanguage(await getTeamLanguage(options.teamId)) ?? DEFAULT_DOCUMENT_LANGUAGE;
  } catch (error) {
    console.error(`Failed to resolve the document language of team ${options.teamId}:`, error);
    return DEFAULT_DOCUMENT_LANGUAGE;
  }
}

/**
 * How a stored document of which only the id is at hand is rendered: in which language, and which of its
 * attachments is the PDF generated when it was sent, if one was.
 */
export async function resolveStoredRendering(
  documentId: string,
): Promise<{ language: DocumentLanguage; generatedPdfAttachment: number | null }> {
  try {
    const [document] = await db
      .select({
        stored: transmittedDocuments.language,
        generatedPdfAttachment: transmittedDocuments.generatedPdfAttachment,
        teamId: transmittedDocuments.teamId,
      })
      .from(transmittedDocuments)
      .where(eq(transmittedDocuments.id, documentId))
      .limit(1);
    if (document) {
      return {
        language: await resolveDocumentLanguage(document),
        generatedPdfAttachment: document.generatedPdfAttachment,
      };
    }
  } catch (error) {
    console.error(`Failed to resolve how document ${documentId} is rendered:`, error);
  }
  return { language: DEFAULT_DOCUMENT_LANGUAGE, generatedPdfAttachment: null };
}
