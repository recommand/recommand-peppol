import { sha256Hex } from "@peppol/data/imports/files";
import { MAX_FILE_SIZE, MAX_PDF_PAGES, MAX_SOURCE_TEXT_LENGTH } from "../config";
import { MEDIA_TYPES } from "../file-kind";
import { PdfUnreadableError, readPdfText } from "../pdf";
import { bodyHeader, coverEmail } from "../cover-email";
import { readSourceText, TextSourceError } from "../text-sources";
import { failure, type ResultContext, type Stage, type StageOutcome } from "../types";

// Enough text for every check that reads it; a very long PDF is cut, not refused.
const MAX_STORED_TEXT = 200_000;

/** The email that the file came with, for the checkpoint. */
async function withEmail(context: ResultContext): Promise<{ email?: string }> {
  const email = await coverEmail(context);
  return email ? { email } : {};
}

/**
 * The text of a spreadsheet, a CSV file or an email body: what the models read in place of
 * a PDF. The body of an email starts with its sender, date and subject, which often name
 * the customer or the order. A file without text is ignored; a text over the limit
 * fails, rather than being cut.
 */
async function sourceText(context: ResultContext): Promise<StageOutcome> {
  let text: string;
  try {
    text = await readSourceText(await context.readFile(context.documentFile.id), context.documentFile.mediaType);
  } catch (error) {
    if (error instanceof TextSourceError) {
      return { failure: failure("file_unreadable", error.message) };
    }
    throw error;
  }
  if (!text) {
    return { ignored: "The file has no content" };
  }
  const header = await bodyHeader(context, context.documentFile);
  if (header) {
    text = `${header}\n\n${text}`;
  }
  if (text.length > MAX_SOURCE_TEXT_LENGTH) {
    return {
      failure: failure("text_limit_exceeded", `The file has more than ${MAX_SOURCE_TEXT_LENGTH} characters of text.`, {
        length: text.length,
        maxLength: MAX_SOURCE_TEXT_LENGTH,
      }),
    };
  }
  return { checkpoint: { text, textHash: sha256Hex(text), ...(await withEmail(context)) } };
}

/**
 * Read the text layer of a PDF, or the text of another file, without a model. A scanned
 * PDF has none, which is not an error. A file over the limits of the models fails here,
 * before any model call: the API refuses such a file at upload, but an email attachment is
 * only checked here.
 */
export const textStage: Stage = {
  name: "text",
  applies: (context) => context.checkpoints.structured?.method === null,
  async run(context) {
    if (context.documentFile.size > MAX_FILE_SIZE) {
      return {
        failure: failure("file_too_large", `The ${context.documentFile.mediaType === MEDIA_TYPES.pdf ? "PDF " : ""}file is larger than ${MAX_FILE_SIZE / 1024 / 1024} MB.`, {
          size: context.documentFile.size,
          maxSize: MAX_FILE_SIZE,
        }),
      };
    }
    if (context.documentFile.mediaType !== MEDIA_TYPES.pdf) {
      return await sourceText(context);
    }
    try {
      const { text, pageCount } = await readPdfText(await context.readFile(context.documentFile.id));
      if (pageCount > MAX_PDF_PAGES) {
        return {
          failure: failure("page_limit_exceeded", `The PDF has ${pageCount} pages; at most ${MAX_PDF_PAGES} are supported.`, {
            pageCount,
            maxPages: MAX_PDF_PAGES,
          }),
        };
      }
      // The hash covers the whole text as `readPdfText` cleaned it, before it is cut: the
      // text every later stage reads. Two text layers that differ only in a control
      // character read the same to them, so they get the same hash.
      return {
        checkpoint: { text: text.slice(0, MAX_STORED_TEXT), pageCount, textHash: sha256Hex(text), ...(await withEmail(context)) },
      };
    } catch (error) {
      if (error instanceof PdfUnreadableError) {
        return { failure: failure("file_unreadable", "The PDF file cannot be read. It may be damaged or encrypted.") };
      }
      throw error;
    }
  },
};
