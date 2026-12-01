import type { Company } from "@peppol/data/companies";
import { type ImportFile, readImportFile } from "@peppol/data/imports/files";
import type { Import } from "@peppol/data/imports/imports";
import {
  type ImportResult,
  ignoreResult,
  publishFailedResult,
  recordAttempt,
  saveResultCheckpoints,
} from "@peppol/data/imports/results";
import { isDataException } from "@peppol/utils/db-errors";
import type { SourceLocation } from "@peppol/types/intake";
import { storable } from "@peppol/utils/storable";
import { PermanentStageError } from "./stages/attempt";
import { checkStage } from "./stages/check";
import { classifyStage } from "./stages/classify";
import { extractStage } from "./stages/extract";
import { publishStage } from "./stages/publish";
import { structuredStage } from "./stages/structured";
import { textStage } from "./stages/text";
import { failure, type Checkpoints, type ResultContext, type Stage, type StageOutcome } from "./types";

/** The stages of one result, in order. Each reads the checkpoints of the stages before it. */
export const STAGES: Stage[] = [structuredStage, textStage, classifyStage, extractStage, checkStage, publishStage];

/**
 * The file with exactly the document of a result: the primary file, or, when the primary
 * location is a page range, the excerpt that `plan` made of those pages.
 */
function documentFileOf(files: Map<string, ImportFile>, primary: SourceLocation): ImportFile {
  const file = files.get(primary.fileId)!;
  const range = primary.range;
  if (!range) {
    return file;
  }
  const excerpt = [...files.values()].find(
    (candidate) =>
      candidate.provenance.kind === "derived" &&
      candidate.provenance.operation === "excerpt" &&
      candidate.provenance.inputs.some(
        (input) => input.fileId === file.id && input.range?.from === range.from && input.range?.to === range.to,
      ),
  );
  if (!excerpt) {
    throw new Error(`No excerpt of pages ${range.from} to ${range.to} of file ${file.id}`);
  }
  return excerpt;
}

export function createResultContext(options: {
  importRow: Import;
  company: Company;
  result: ImportResult;
  files: ImportFile[];
  onProgress?: () => Promise<void>;
}): ResultContext {
  const files = new Map(options.files.map((file) => [file.id, file]));
  const primary = options.result.locations.find((location) => location.role === "primary")!;
  const bytes = new Map<string, Promise<Buffer>>();
  const context: ResultContext = {
    importRow: options.importRow,
    company: options.company,
    result: { ...options.result, locations: [...options.result.locations] },
    checkpoints: { ...(options.result.checkpoints as Checkpoints) },
    files,
    primaryFile: files.get(primary.fileId)!,
    documentFile: documentFileOf(files, primary),
    readFile: (fileId) => {
      if (!bytes.has(fileId)) {
        const read = readImportFile(files.get(fileId)!);
        read.catch(() => bytes.delete(fileId));
        bytes.set(fileId, read);
      }
      return bytes.get(fileId)!;
    },
    addLocation: (location) => {
      if (!context.result.locations.some((existing) => existing.fileId === location.fileId)) {
        context.result.locations.push(location);
      }
    },
    addFile: (file) => files.set(file.id, file),
    recordAttempt: (attempt) =>
      recordAttempt({ ...attempt, importId: options.importRow.id, resultId: options.result.id }),
    progress: options.onProgress ?? (async () => {}),
  };
  return context;
}

/** A permanent error of a stage is its failure; any other error is thrown and retried. */
async function runStage(stage: Stage, context: ResultContext): Promise<StageOutcome> {
  try {
    return await stage.run(context);
  } catch (error) {
    if (error instanceof PermanentStageError) {
      return { failure: error.failure };
    }
    throw error;
  }
}

/**
 * Run the stages of one result from its first stage without a checkpoint. A stage's
 * checkpoint is saved before the next stage starts, so a retry does not repeat a model
 * call. A failure or an ignored result ends it; so does publication.
 *
 * What a stage returns passes through `storable` before the next stage reads it or it is
 * saved, so the stages after it, and a retry that loads the checkpoint, see the same
 * values. A data exception of the database fails the result at once: the same values
 * would fail on every retry.
 */
export async function runResult(context: ResultContext): Promise<void> {
  const save = () =>
    saveResultCheckpoints(context.result.id, context.checkpoints, context.result.locations);
  const planned = context.checkpoints.plan;
  if (planned?.failure) {
    // `plan` already knows that the result fails, for example a PDF whose documents it
    // cannot tell apart. No stage runs.
    await publishFailedResult(context.importRow.id, context.result.id, planned.failure);
    return;
  }
  for (const stage of STAGES) {
    if (stage.name in context.checkpoints || (stage.applies && !stage.applies(context))) {
      continue;
    }
    try {
      const outcome = storable(await runStage(stage, context));
      if ("checkpoint" in outcome) {
        (context.checkpoints as Record<string, unknown>)[stage.name] = outcome.checkpoint;
        await save();
        await context.progress();
        continue;
      }
      if ("failure" in outcome) {
        await save();
        await publishFailedResult(context.importRow.id, context.result.id, outcome.failure);
      } else if ("ignored" in outcome) {
        await save();
        await ignoreResult(context.result.id, outcome.ignored);
      }
      return;
    } catch (error) {
      if (!isDataException(error)) {
        throw error;
      }
      console.error(`Result ${context.result.id} has a value the database refuses, in stage ${stage.name}:`, error);
      await publishFailedResult(
        context.importRow.id,
        context.result.id,
        failure("input_rejected", "The database refused a value read from the document. Processing it again gives the same answer.", {
          stage: stage.name,
        }),
      );
      return;
    }
  }
}
