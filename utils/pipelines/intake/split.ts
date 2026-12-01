import type { ImportFile } from "@peppol/data/imports/files";
import type { Import } from "@peppol/data/imports/imports";
import { type AttemptRecord, recordAttempt } from "@peppol/data/imports/results";
import type { FileSplit, PageRange, PageRotation, SplitRange } from "@peppol/types/intake";
import { INTAKE_MODEL_IDS } from "./models/config";
import { getIntakeLanguageModel, splitWithModel } from "./models/llm";
import type { SplitOutput, TextDirection } from "./schemas";
import { PermanentStageError, withAttempt } from "./stages/attempt";

/**
 * The clockwise turn that makes text upright that reads in a direction. The model names
 * the direction, not the turn: Gemini 3.8 Flash found every sideways page, but gave 270
 * for 90 and 90 for 270 each time; it named the direction correctly each time.
 */
const UPRIGHT_TURNS: Record<TextDirection, PageRotation["rotation"]> = {
  bottom_to_top: 90,
  upside_down: 180,
  top_to_bottom: 270,
};

/**
 * The pages to turn upright from the answer of the model: each page of the PDF once, with
 * a turn of 90, 180 or 270 degrees. Another entry is left out, so its page stays as it is.
 */
function rotationsFromOutput(output: SplitOutput, pageCount: number): PageRotation[] {
  const rotations = new Map<number, PageRotation>();
  for (const entry of Array.isArray(output.rotatedPages) ? output.rotatedPages : []) {
    if (
      Number.isInteger(entry?.page) &&
      entry.page >= 1 &&
      entry.page <= pageCount &&
      Object.hasOwn(UPRIGHT_TURNS, entry.textReads) &&
      !rotations.has(entry.page)
    ) {
      rotations.set(entry.page, { page: entry.page, rotation: UPRIGHT_TURNS[entry.textReads] });
    }
  }
  return [...rotations.values()].sort((a, b) => a.page - b.page);
}

/**
 * The split from the answer of the model, when it is a valid division of the pages: the
 * ranges in page order, without gaps or overlaps, from page 1 to the last page. Any other
 * answer, and an answer the model is not sure of, gives no boundaries: the PDF stays one
 * unit, as a PDF of one page does. Intake does not guess where a document starts. When the
 * PDF does hold more than one document, extraction sees it and the result fails with
 * `multiple_messages_detected`. The pages to turn upright are kept in both cases.
 */
export function splitFromOutput(output: SplitOutput, pageCount: number, model: string): FileSplit {
  const rotations = rotationsFromOutput(output, pageCount);
  const withRotations = rotations.length > 0 ? { rotations } : {};
  const uncertain = (reason: string) => ({ uncertain: reason, model, ...withRotations });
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
    ...withRotations,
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

/** The pages of a split PDF to turn upright before the stages read them. */
export function splitRotations(split: FileSplit | undefined): PageRotation[] {
  return split && !("failure" in split) ? (split.rotations ?? []) : [];
}

/**
 * Ask the model which business documents a PDF holds, and which of its pages are not upright. The call is recorded as an attempt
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
    const call = { stage: "split", purpose: "split", model: INTAKE_MODEL_IDS.standard } as const;
    const { output, model: modelId } = await withAttempt(recorder, call, () => splitWithModel({ model, pdf, pageCount }));
    return splitFromOutput(output, pageCount, modelId);
  } catch (error) {
    if (error instanceof PermanentStageError) {
      return { failure: error.failure };
    }
    throw error;
  }
}
