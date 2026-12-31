import { z } from "zod";
import "zod-openapi/extend";

/**
 * The languages documents render in: the ones this package has a translation file for, plus
 * English. Written out because the API reference lists them; a test compares it with the files.
 */
export const DOCUMENT_LANGUAGES = ["en", "nl", "fr", "de"] as const;

export type DocumentLanguage = (typeof DOCUMENT_LANGUAGES)[number];

export const DEFAULT_DOCUMENT_LANGUAGE: DocumentLanguage = "en";

export const documentLanguageSchema = z.enum(DOCUMENT_LANGUAGES).openapi({
  description: "A language documents can be rendered in, as an ISO 639-1 code.",
  ref: "DocumentLanguage",
});

/** The document language a stored language tag stands for (`nl-BE` is `nl`), or null when there is none. */
export function toDocumentLanguage(language: string | null | undefined): DocumentLanguage | null {
  const code = language?.trim().split("-")[0]?.toLowerCase();
  return DOCUMENT_LANGUAGES.find((supported) => supported === code) ?? null;
}
