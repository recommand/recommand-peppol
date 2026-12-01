import type { Company } from "@peppol/data/companies";
import type { ImportFile } from "@peppol/data/imports/files";
import type { Import } from "@peppol/data/imports/imports";
import type { AttemptRecord, ImportResult } from "@peppol/data/imports/results";
import type { Failure, Finding, ProcessingMethod, SourceLocation } from "@peppol/types/intake";

export type StageName = "structured" | "text" | "classify" | "extract" | "check" | "publish";

/** A step of `plan`, before the results exist, that can call a model. */
export type PlanStepName = "split";

/** The step of an attempt row: a result stage, or a step of `plan`. */
export type AttemptStage = StageName | PlanStepName;

/** The XML of a result, parsed with a registered format. */
export type ParsedXml = {
  formatKey: string;
  type: string;
  processId: string;
  document: unknown;
  /** The file the XML is in: the primary file, or the file unwrapped from a PDF. */
  xmlFileId: string;
};

/** No XML: the result goes the AI path. */
export type StructuredCheckpoint = ({ method: "parsed" } & ParsedXml) | { method: null };

/**
 * The text the models read: the text layer of a PDF, or the text of a spreadsheet or an
 * email body. `pageCount` is set for a PDF only. `email` is the email that the file came
 * with, which the models get as context: its headers and its body (see `cover-email.ts`).
 */
export type TextCheckpoint = { text: string; pageCount?: number; textHash: string; email?: string };

export type ClassifyCheckpoint = {
  type: string;
  probability: number;
  probabilities: Record<string, number>;
  model: string;
};

export type ExtractCheckpoint = {
  document: unknown;
  findings: Finding[];
  model: string;
};

/** The document to publish, parsed with its type's schema, and what the checks found. */
export type CheckCheckpoint = { document: unknown; findings: Finding[] };

/**
 * What `plan` decided for a result before any stage ran: a PDF that the model service
 * refused in the split step, or a document of a split PDF whose pages could not be copied, fails.
 */
export type PlanCheckpoint = { failure: Failure };

export type Checkpoints = {
  plan?: PlanCheckpoint;
  structured?: StructuredCheckpoint;
  text?: TextCheckpoint;
  classify?: ClassifyCheckpoint;
  extract?: ExtractCheckpoint;
  check?: CheckCheckpoint;
};

/** What a stage of one result works with. */
export type ResultContext = {
  importRow: Import;
  company: Company;
  result: ImportResult;
  checkpoints: Checkpoints;
  /** Every file of the import, by id. */
  files: Map<string, ImportFile>;
  primaryFile: ImportFile;
  /**
   * The file with exactly the document of the result: the primary file, or, for a
   * result of some pages of a PDF, the excerpt with those pages. The stages that read the
   * PDF read this file.
   */
  documentFile: ImportFile;
  /** The bytes of a file of the import, read once. */
  readFile: (fileId: string) => Promise<Buffer>;
  /** Add a location to the result, saved with the next checkpoint. */
  addLocation: (location: SourceLocation) => void;
  /** Make a file known to the context, for a file a stage derived. */
  addFile: (file: ImportFile) => void;
  recordAttempt: (attempt: Omit<AttemptRecord, "importId" | "resultId" | "fileId">) => Promise<void>;
  /** Tell the worker that the result makes progress, so that it keeps its lease. */
  progress: () => Promise<void>;
};

export type StageOutcome =
  | { checkpoint: unknown }
  | { ignored: string }
  | { failure: Failure }
  | { published: string };

/**
 * One step of processing a result. A stage that does not apply to a result is skipped
 * without a checkpoint; a stage that throws is retried later, from its own start, unless
 * the error is permanent (`PermanentStageError`), which fails the result.
 */
export type Stage = {
  name: StageName;
  applies?: (context: ResultContext) => boolean;
  run: (context: ResultContext) => Promise<StageOutcome>;
};

/** The parsed or extracted document a result publishes, and how it was read. */
export function processingMethodOf(checkpoints: Checkpoints): ProcessingMethod {
  return checkpoints.structured?.method === "parsed" ? "parsed" : "extracted";
}

export function failure(code: string, message: string, context?: Record<string, unknown>): Failure {
  return context ? { code, message, context } : { code, message };
}
