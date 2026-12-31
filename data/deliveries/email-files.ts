import {
  loadStoredAttachments,
  offloadMissingAttachments,
  type DocumentLocator,
  type StoredAttachments,
} from "@peppol/data/deliveries/email-source";
import { buildDocumentEmailAttachments } from "@peppol/data/email/document-attachments";
import { getDocumentFilename, type ParsedDocument } from "@peppol/utils/document-filename";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import { SendingFailure } from "@peppol/utils/pipelines/sending/errors";
import type { StoredDocumentType } from "@peppol/utils/type-repository/document-types/types";

// An email sent with a format or profile of its own carries files that were made for
// it, such as a visual PDF or a Factur-X invoice, and that the stored document does
// not have. They are kept with the document as they were made, so a retry of the email
// sends the same files and does not depend on the services that made them. An email
// that carries the stored document itself has nothing to keep.

/**
 * The files of an email, each without its content when the document already stores
 * that: as one of its own attachments, or as its original payload.
 */
export type StoredEmailFiles = StoredAttachments<Attachment & { storedIndex?: number; originalPayload?: true }>;

/** The files an email carries when they were made for it, or undefined when it carries the stored document. */
export function madeEmailFiles(
  type: StoredDocumentType,
  made: { attachmentOverride?: Attachment[]; structured?: { xml: string; parsed: ParsedDocument } },
): Attachment[] | undefined {
  const { attachmentOverride, structured } = made;
  if (!attachmentOverride && !structured) return;
  return buildDocumentEmailAttachments(getDocumentFilename(type, structured?.parsed ?? null), {
    parsedDocument: structured?.parsed ?? null,
    xmlDocument: structured?.xml ?? null,
    attachmentOverride,
  }).map((file) => ({
    id: file.Name,
    filename: file.Name,
    mimeCode: file.ContentType,
    description: null,
    embeddedDocument: file.Content,
    url: null,
  }));
}

/**
 * What to keep with the document for `files`. Content the document does not store yet
 * goes to S3, or stays in the database when that is not possible, so it is never lost.
 * Pass the original payload only once it is stored.
 */
export async function storeEmailFiles(
  document: DocumentLocator,
  files: Attachment[],
  stored: { attachments: Attachment[]; originalPayload?: Buffer },
): Promise<StoredEmailFiles> {
  const originalPayload = stored.originalPayload?.toString("base64");
  const kept: StoredEmailFiles = {
    attachments: files.map(({ embeddedDocument, ...file }) => {
      if (originalPayload && embeddedDocument === originalPayload) return { ...file, originalPayload: true };
      const storedIndex = stored.attachments.findIndex((a) => a.embeddedDocument === embeddedDocument);
      return storedIndex < 0 ? { ...file, embeddedDocument } : { ...file, storedIndex };
    }),
  };
  await offloadMissingAttachments(document, kept, "email-files");
  return kept;
}

/** The files of an email as they were sent. Throws a `SendingFailure` when they cannot be read. */
export async function restoreEmailFiles(
  kept: StoredEmailFiles,
  stored: { attachments: Attachment[]; originalPayload: () => Promise<Buffer | null> },
): Promise<Attachment[]> {
  const files = await loadStoredAttachments(kept);
  const payload = files.some((file) => file.originalPayload)
    ? await stored.originalPayload().catch(() => {
        throw new SendingFailure("Could not download email attachments.", 503);
      })
    : null;
  return files.map(({ storedIndex, originalPayload, ...file }) => {
    const embeddedDocument = originalPayload
      ? payload?.toString("base64")
      : storedIndex === undefined
        ? file.embeddedDocument
        : stored.attachments[storedIndex]?.embeddedDocument;
    if (!embeddedDocument) throw new SendingFailure("An attachment of this email is no longer stored.", 422);
    return { ...file, embeddedDocument };
  });
}
