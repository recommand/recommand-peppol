import { SendingFailure } from "@peppol/utils/pipelines/sending/errors";
import { withTimeout } from "@peppol/utils/timeout";
import { downloadTextFile, isS3Enabled, uploadFile } from "@core/lib/s3";
import { documentS3KeyPrefix, S3_OPERATION_TIMEOUT_MS } from "@peppol/data/offload/storage";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import type { PreparedDocument } from "@peppol/utils/pipelines/sending/types";

export type DocumentLocator = Parameters<typeof documentS3KeyPrefix>[0];
/** Attachments kept with a document: in the database, or in S3 under `attachmentKey`. */
export type StoredAttachments<T extends Attachment = Attachment> = {
  attachments: T[];
  attachmentKey?: string;
};
export type FallbackSource = StoredAttachments<Attachment & { storedIndex?: number }> & {
  fields: Record<string, unknown>;
  omitted?: string[];
};

export function fallbackSource({ emailSource, parsed }: PreparedDocument): FallbackSource | undefined {
  if (!emailSource) return;
  const { attachments, ...original } = emailSource;
  const fields = Object.fromEntries(Object.entries(original).filter(
    ([name, value]) => JSON.stringify(value) !== JSON.stringify(parsed[name]),
  ));
  const stored: Attachment[] = parsed.attachments ?? [];
  return {
    fields,
    omitted: Object.keys(parsed).filter((name) => !Object.hasOwn(original, name) && name !== "attachments"),
    attachments: (attachments ?? []).map(({ embeddedDocument, ...metadata }) => {
      if (!embeddedDocument) return metadata;
      const storedIndex = stored.findIndex((a) => a.embeddedDocument === embeddedDocument);
      return storedIndex < 0 ? { ...metadata, embeddedDocument } : { ...metadata, storedIndex };
    }),
  };
}

/** Moves attachments that carry content to S3. They stay where they are when that fails. */
export async function offloadMissingAttachments(
  doc: DocumentLocator,
  source: StoredAttachments,
  name: "email-source" | "email-files" = "email-source",
) {
  if (!source.attachments.some((a) => a.embeddedDocument) || !isS3Enabled()) return;
  try {
    const key = `${documentS3KeyPrefix(doc)}.${name}.json`;
    await withTimeout(
      uploadFile(key, JSON.stringify(source.attachments), { type: "application/json" }),
      S3_OPERATION_TIMEOUT_MS,
      "Upload email attachments",
    );
    source.attachments = [];
    source.attachmentKey = key;
  } catch (error) {
    console.error("Keeping email attachments with the document", error);
  }
}

export async function loadStoredAttachments<T extends Attachment>(source: StoredAttachments<T>): Promise<T[]> {
  if (!source.attachmentKey) return source.attachments;
  const json = await downloadTextFile(source.attachmentKey, { timeoutMs: S3_OPERATION_TIMEOUT_MS })
    .catch(() => { throw new SendingFailure("Could not download email attachments.", 503); });
  return JSON.parse(json);
}

export async function restoreEmailSource(source: FallbackSource, parsed: unknown) {
  if (!parsed || typeof parsed !== "object") throw new Error("Missing billing document");
  const stored = "attachments" in parsed && Array.isArray(parsed.attachments) ? parsed.attachments : [];
  const attachments = await loadStoredAttachments(source);
  return {
    ...Object.fromEntries(Object.entries(parsed).filter(([name]) => !source.omitted?.includes(name))),
    ...source.fields,
    attachments: attachments.map(({ storedIndex, ...attachment }) => {
      if (storedIndex === undefined) return attachment;
      const embeddedDocument = stored[storedIndex]?.embeddedDocument;
      if (!embeddedDocument) throw new Error("Missing billing attachment");
      return { ...attachment, embeddedDocument };
    }),
  };
}
