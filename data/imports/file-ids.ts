import { monotonicFactory } from "ulid";

// Monotonic, so the files of an import, stored in one go, list in the order they came in.
const fileUlid = monotonicFactory();

/** The id of a new file, for a file that another file of the same upload names as its input. */
export function newImportFileId(): string {
  return `file_${fileUlid()}`;
}
