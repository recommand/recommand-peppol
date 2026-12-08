// Shapes that document intake stores and returns. They follow the Services API v2
// models of the same name: an import, its results, the files they point at, and the
// failures and findings of processing.

export const importChannels = ["api", "email"] as const;

export type DocumentDirection = "incoming" | "outgoing";

export const importStatuses = [
  "queued",
  "processing",
  "completed",
  "partially_completed",
  "failed",
  "ignored",
] as const;
export type ImportStatus = (typeof importStatuses)[number];

export const FINAL_IMPORT_STATUSES: readonly ImportStatus[] = [
  "completed",
  "partially_completed",
  "failed",
  "ignored",
];

export const importResultStatuses = ["pending", "document", "failed", "ignored"] as const;
export type ImportResultStatus = (typeof importResultStatuses)[number];

export const inboundAddressStatuses = ["provisioning", "active", "failed"] as const;
export type InboundAddressStatus = (typeof inboundAddressStatuses)[number];

export const documentSourceChannels = ["peppol", "email", "api"] as const;

export const processingMethods = ["parsed", "extracted"] as const;
export type ProcessingMethod = (typeof processingMethods)[number];

export type Issue = {
  code: string;
  message: string;
  pointer?: string;
};

/** Why an import or one of its results could not produce a document. */
export type Failure = {
  code: string;
  message: string;
  issues?: Issue[];
  context?: Record<string, unknown>;
};

/**
 * A value that a document states and that its own other values contradict, for
 * example a line amount that is not its quantity times its price. The pointer is a
 * JSON Pointer into the document.
 */
export type Discrepancy = {
  pointer: string;
  stated: string;
  expected: string;
  message: string;
};

/** A remark about a published document that did not stop its publication. */
export type Finding = {
  code: string;
  severity: "info" | "warning" | "error";
  scope: "extraction" | "business";
  message: string;
  pointer?: string;
};

/** Pages of a PDF, counting from 1; `to` is included. */
export type PageRange = { type: "pages"; from: number; to: number };

/** The pages of a file; null for the whole file. */
export type SourceRange = PageRange | null;

/** Where a result comes from: a file, its role and its pages. */
export type SourceLocation = {
  fileId: string;
  role: "primary" | "supporting";
  range: SourceRange;
};

export type FileProvenance =
  | { kind: "source" }
  | {
      kind: "derived";
      /**
       * unwrap: the XML embedded in a PDF. excerpt: the pages of one document of a PDF.
       * extract: the body of an email, taken from its MIME source.
       */
      operation: "unwrap" | "excerpt" | "extract";
      inputs: { fileId: string; range: SourceRange }[];
    };

/** One range of pages of a split PDF: a business document, or other pages of no document. */
export type SplitRange = PageRange & { kind: "document" | "other"; description: string };

/** A page of a PDF whose text is not upright, with the clockwise turn in degrees that makes it upright. */
export type PageRotation = { page: number; rotation: 90 | 180 | 270 };

/**
 * The answer of the split step for one PDF, kept in the plan checkpoint: its ranges and
 * the model that found them; why the answer gives no clear boundaries, so the PDF stays
 * whole; or the failure of the PDF when the model service refused it. `rotations` gives
 * the pages to turn upright before the stages read them; a split from before it was
 * asked has none.
 */
export type FileSplit =
  | { ranges: SplitRange[]; model: string; rotations?: PageRotation[] }
  | { uncertain: string; model: string; rotations?: PageRotation[] }
  | { failure: Failure };

/** The plan checkpoint of an import: the split of each PDF, then the results. */
export type ImportPlanCheckpoint = { splits?: Record<string, FileSplit>; resultIds?: string[] };

/** What a file's bytes are, as far as intake recognises them. */
export type FileFormat = "pdf" | "ubl" | "cii" | "xml" | "mime" | "xlsx" | "csv" | "html" | "text";

/** How an import arrived: the API request or the email that carried it. */
export type ImportSource =
  | { channel: "api"; requestId: string }
  | {
      channel: "email";
      from: string | null;
      to: string;
      subject: string | null;
      receivedAt: string | null;
      authentication: { spf: string | null; dkim: string | null };
    };
