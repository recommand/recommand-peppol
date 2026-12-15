import { SendingFailure } from "@peppol/utils/pipelines/sending/errors";
import { withTimeout } from "@peppol/utils/timeout";
import { downloadTextFile, isS3Enabled, uploadFile } from "@core/lib/s3";
import { documentS3KeyPrefix, S3_OPERATION_TIMEOUT_MS } from "@peppol/data/offload/storage";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import type { PreparedDocument } from "@peppol/utils/pipelines/sending/types";

type Locator = Parameters<typeof documentS3KeyPrefix>[0];
type SourceAttachment = Attachment & { storedIndex?: number };
export type FallbackSource = {
  fields: Record<string, unknown>;
  omitted?: string[];
  attachments: SourceAttachment[];
  attachmentKey?: string;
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

export async function offloadMissingAttachments(doc: Locator, source: FallbackSource) {
  if (!source.attachments.some((a) => a.embeddedDocument) || !isS3Enabled()) return;
  try {
    const key = documentS3KeyPrefix(doc) + ".email-source.json";
    await withTimeout(
      uploadFile(key, JSON.stringify(source.attachments), { type: "application/json" }),
      S3_OPERATION_TIMEOUT_MS,
      "Upload email fallback attachments",
    );
    source.attachments = [];
    source.attachmentKey = key;
  } catch (error) {
    console.error("Keeping fallback source attachments with the document", error);
  }
}

export async function restoreEmailSource(source: FallbackSource, parsed: unknown) {
  if (!parsed || typeof parsed !== "object") throw new Error("Missing billing document");
  const stored = "attachments" in parsed && Array.isArray(parsed.attachments) ? parsed.attachments : [];
  let attachments = source.attachments;
  if (source.attachmentKey) {
    const json = await downloadTextFile(source.attachmentKey, { timeoutMs: S3_OPERATION_TIMEOUT_MS })
      .catch(() => { throw new SendingFailure("Could not download email attachments.", 503); });
    attachments = JSON.parse(json);
  }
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
