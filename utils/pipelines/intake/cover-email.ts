import type { ImportFile } from "@peppol/data/imports/files";
import { MAX_COVER_EMAIL_LENGTH } from "./config";
import { EmailUnreadableError, emailHeaderText, emailText } from "./email";
import { MEDIA_TYPES } from "./file-kind";
import type { ResultContext } from "./types";

// The email that a file came with. Its body is not a document when the email has a
// document attached, and it is not stored then (`withoutCoverNotes`), but it often says
// what the attachment is ("voici notre commande") and gives what the attachment leaves
// out, such as the name and address of the buyer in a signature. The models get it as
// context of the attachment, read from the MIME source.

/** Whether a file is the body of an email: HTML or plain text that came with the import, not a file that intake made. */
function isBody(file: ImportFile): boolean {
  return (
    (file.mediaType === MEDIA_TYPES.html || file.mediaType === MEDIA_TYPES.text) &&
    (file.provenance.kind === "source" || file.provenance.operation === "extract")
  );
}

/**
 * The sender, date and subject of the email that a body was taken from, or null when the
 * body has no MIME source, or its headers cannot be read.
 */
export async function bodyHeader(context: ResultContext, body: ImportFile): Promise<string | null> {
  const provenance = body.provenance;
  const source = provenance.kind === "derived" ? context.files.get(provenance.inputs[0]?.fileId ?? "") : undefined;
  if (!source || source.mediaType !== MEDIA_TYPES.eml || !isBody(body)) {
    return null;
  }
  try {
    return (await emailHeaderText(await context.readFile(source.id))) || null;
  } catch (error) {
    if (error instanceof EmailUnreadableError) return null;
    throw error;
  }
}

/**
 * The email that a file came in: the MIME source that it was taken from, or, for a file
 * that came as it is, the MIME source of the import. A file that intake made of another
 * file, such as the pages of a PDF, came in the email of that file. Null when there is no
 * MIME source, for example an inbound email without its raw source.
 */
function emailOf(files: Map<string, ImportFile>, file: ImportFile): string | null {
  let current: ImportFile | undefined = file;
  while (current?.provenance.kind === "derived" && current.provenance.operation !== "extract") {
    current = files.get(current.provenance.inputs[0]?.fileId ?? "");
  }
  if (!current) {
    return null;
  }
  if (current.provenance.kind === "derived") {
    return current.provenance.inputs[0]?.fileId ?? null;
  }
  // The first email of the import is the one it came as; a later one is an attached email.
  const source = [...files.values()]
    .filter((candidate) => candidate.provenance.kind === "source" && candidate.mediaType === MEDIA_TYPES.eml)
    .sort((a, b) => a.id.localeCompare(b.id))[0];
  return source && source.id !== current.id ? source.id : null;
}

/**
 * The email that the document of a result came in, read from its MIME source: its
 * sender, date and subject, and the text of its body, cut to a length that is enough for a
 * cover note. For an attachment of an attached email, that is the attached email, which
 * says what its attachment is. Null for the body itself, which is the document, and when
 * there is no MIME source or it cannot be read.
 */
export async function coverEmail(context: ResultContext): Promise<string | null> {
  const parent = isBody(context.documentFile) ? null : emailOf(context.files, context.documentFile);
  if (!parent) {
    return null;
  }
  try {
    const email = await emailText(await context.readFile(parent));
    return email ? email.slice(0, MAX_COVER_EMAIL_LENGTH) : null;
  } catch (error) {
    if (error instanceof EmailUnreadableError) return null;
    throw error;
  }
}
