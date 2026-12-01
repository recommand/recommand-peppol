import { MEDIA_TYPES } from "./file-kind";
import type { DocumentInput } from "./models/llm";
import type { ResultContext } from "./types";

/**
 * What the extraction model reads of a result: the PDF of its document, or the text that
 * the text stage read of a spreadsheet, a CSV file or an email body; and the email that
 * the file came with.
 */
export async function documentInput(context: ResultContext): Promise<DocumentInput> {
  const file = context.documentFile;
  const email = context.checkpoints.text?.email;
  const withEmail = email ? { email } : {};
  if (file.mediaType === MEDIA_TYPES.pdf) {
    return { pdf: await context.readFile(file.id), ...withEmail };
  }
  const text = context.checkpoints.text?.text ?? "";
  if (file.mediaType === MEDIA_TYPES.xlsx || file.mediaType === MEDIA_TYPES.csv) {
    return { text, description: `The document is the spreadsheet "${file.filename}".`, ...withEmail };
  }
  const source = context.importRow.source;
  const subject = source.channel === "email" && source.subject ? ` with the subject "${source.subject}"` : "";
  return { text, description: `The document is the body of an email${subject}.` };
}
