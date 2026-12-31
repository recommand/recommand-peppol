import type { DocumentEmailContent } from "@peppol/data/deliveries/email-content";
import { restoreEmailFiles, storeEmailFiles, type StoredEmailFiles } from "@peppol/data/deliveries/email-files";
import { parsedAttachments, resolveDocumentOriginalPayload } from "@peppol/data/offload/storage";
import { enqueueS3PrefixDeletions } from "@peppol/data/s3-deletion";
import { transmittedDocuments } from "@peppol/db/schema";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import { db } from "@recommand/db";
import { eq, sql } from "drizzle-orm";

type StoredDocument = Pick<
  typeof transmittedDocuments.$inferSelect,
  "id" | "teamId" | "companyId" | "createdAt" | "s3KeyPrefix" | "originalPayloadLocation"
>;

/**
 * Keeps the files made for a document's email with it, before the email leaves, and
 * drops what they were made from. `parsed` is the document with its attachments.
 * `content` is the rest of the email, for a document that does not have it yet.
 */
export async function keepEmailFiles(
  document: StoredDocument,
  parsed: unknown,
  files: Attachment[],
  content: DocumentEmailContent,
): Promise<void> {
  const kept = await storeEmailFiles(document, files, { attachments: parsedAttachments(parsed) });
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        sourceKey: sql<string | null>`${transmittedDocuments.emailContent} #>> '{preparation,source,attachmentKey}'`,
      })
      .from(transmittedDocuments)
      .where(eq(transmittedDocuments.id, document.id))
      .for("update");
    if (!current) {
      // Deleted in the meantime, so nothing would ever delete the files.
      if (kept.attachmentKey) await enqueueS3PrefixDeletions(tx, [kept.attachmentKey]);
      return;
    }
    await tx
      .update(transmittedDocuments)
      .set({
        emailContent: sql`(coalesce(${transmittedDocuments.emailContent}, ${JSON.stringify(content)}::jsonb) - 'preparation')
          || jsonb_build_object('files', ${JSON.stringify(kept)}::jsonb)`,
      })
      .where(eq(transmittedDocuments.id, document.id));
    if (current.sourceKey) await enqueueS3PrefixDeletions(tx, [current.sourceKey]);
  });
}

/** The files kept with a document's email, as they were sent. */
export async function loadEmailFiles(
  document: StoredDocument,
  parsed: unknown,
  kept: StoredEmailFiles,
): Promise<Attachment[]> {
  return await restoreEmailFiles(kept, {
    attachments: parsedAttachments(parsed),
    originalPayload: () => resolveDocumentOriginalPayload(document),
  });
}
