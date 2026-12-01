import { MEDIA_TYPES } from "./file-kind";
import type { IntakeModelTier } from "./models/config";
import type { DocumentInput } from "./models/llm";
import { CELL_FORMAT } from "./text-sources";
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
    return { text, description: `The document is the spreadsheet "${file.filename}". ${CELL_FORMAT}`, ...withEmail };
  }
  const source = context.importRow.source;
  const subject = source.channel === "email" && source.subject ? ` with the subject "${source.subject}"` : "";
  return { text, description: `The document is the body of an email${subject}.` };
}

/** Whether the document is a PDF without a text layer: a scan, which a model reads from its images only. */
export function isScan(context: ResultContext) {
  return context.documentFile.mediaType === MEDIA_TYPES.pdf && !context.checkpoints.text?.text?.trim();
}

/**
 * The model tier that reads the document. The standard model reads a scan unreliably: it
 * often reads no lines or the quantity of another row, and it nearly always marks lines it
 * is not sure of, which then go to the escalation model anyway. So a scan goes to the
 * escalation model only, and every other document to the standard model first.
 */
export function readingTier(context: ResultContext): IntakeModelTier {
  return isScan(context) ? "escalation" : "standard";
}
