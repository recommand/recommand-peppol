import type { ImportFile } from "@peppol/data/imports/files";
import type { Import } from "@peppol/data/imports/imports";
import { type AttemptRecord, recordAttempt } from "@peppol/data/imports/results";
import type { FileSplit, PageRange, SplitRange } from "@peppol/types/intake";
import { getIntakeLanguageModel, splitWithModel } from "./models/claude";
import type { SplitOutput } from "./schemas";
import { PermanentStageError, withAttempt } from "./stages/attempt";

/**
 * The split from the answer of the model, when it is a valid division of the pages: the
 * ranges in page order, without gaps or overlaps, from page 1 to the last page. Any other
 * answer, and an answer the model is not sure of, gives no boundaries: the PDF stays one
 * unit, as a PDF of one page does. Intake does not guess where a document starts. When the
 * PDF does hold more than one document, extraction sees it and the result fails with
 * `multiple_messages_detected`.
 */
export function splitFromOutput(output: SplitOutput, pageCount: number, model: string): FileSplit {
  const uncertain = (reason: string) => ({ uncertain: reason, model });
  if (output.uncertain) {
    return uncertain("The model could not tell the documents apart.");
  }
  const ranges = Array.isArray(output.ranges) ? output.ranges : [];
  if (ranges.length === 0) {
    return uncertain("The model gave no ranges.");
  }
  let next = 1;
  for (const range of ranges) {
    const valid =
      Number.isInteger(range.firstPage) &&
      Number.isInteger(range.lastPage) &&
      range.firstPage === next &&
      range.lastPage >= range.firstPage &&
      (range.kind === "document" || range.kind === "other");
    if (!valid) {
      return uncertain(`The ranges do not divide the ${pageCount} pages in order.`);
    }
    next = range.lastPage + 1;
  }
  if (next !== pageCount + 1) {
    return uncertain(`The ranges do not divide the ${pageCount} pages in order.`);
  }
  return {
    ranges: ranges.map(
      (range): SplitRange => ({
        type: "pages",
        from: range.firstPage,
        to: range.lastPage,
        kind: range.kind,
        description: typeof range.description === "string" ? range.description : "",
      }),
    ),
    model,
  };
}

/**
 * The page ranges of the documents of a split PDF, or null when the PDF is one unit: the
 * split gave no clear boundaries, found no document (the stages then decide what the PDF
 * is, as for any PDF), or found one document on all pages.
 */
export function documentRanges(split: FileSplit, pageCount: number): PageRange[] | null {
  if (!("ranges" in split)) {
    return null;
  }
  const ranges = split.ranges
    .filter((range) => range.kind === "document")
    .map(({ type, from, to }): PageRange => ({ type, from, to }));
  if (ranges.length === 0 || (ranges.length === 1 && ranges[0].from === 1 && ranges[0].to === pageCount)) {
    return null;
  }
  return ranges;
}

/**
 * Ask the model which business documents a PDF holds. The call is recorded as an attempt
 * of the import, with the file it read. A refusal of the model service is the failure of
 * the file; any other error is thrown, and the import is retried.
 */
export async function splitPdf(importRow: Import, file: ImportFile, pdf: Uint8Array, pageCount: number): Promise<FileSplit> {
  const model = getIntakeLanguageModel();
  if (!model) {
    throw new Error("No extraction model is configured");
  }
  const recorder = {
    recordAttempt: (attempt: Omit<AttemptRecord, "importId" | "resultId" | "fileId">) =>
      recordAttempt({ ...attempt, importId: importRow.id, resultId: null, fileId: file.id }),
  };
  try {
    const { output, model: modelId } = await withAttempt(recorder, "split", () => splitWithModel({ model, pdf, pageCount }));
    return splitFromOutput(output, pageCount, modelId);
  } catch (error) {
    if (error instanceof PermanentStageError) {
      return { failure: error.failure };
    }
    throw error;
  }
}
