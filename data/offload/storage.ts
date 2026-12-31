import { sql } from "drizzle-orm";
import { transmittedDocuments } from "@peppol/db/schema";
import { downloadBinaryFile, downloadTextFile, uploadFile } from "@core/lib/s3";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";

export type OriginalPayloadContainerFormat = "none" | "pdf";

// Upper bound on any single S3 request before we give up on it, protecting
// against a request that hangs indefinitely (a stalled connection never
// returning) from blocking a worker or a user-facing request forever.
export const S3_OPERATION_TIMEOUT_MS = 60_000;

// ----------------------------------------------------------------------------
// Document payload storage. The raw xml and the (potentially heavy)
// parsed.attachments of a transmitted document are kept in the database for fast
// access and gradually offloaded to S3 by a background worker (see ./index).
// These helpers derive the S3 keys, resolve a payload from wherever it currently
// lives (database or S3), and clean up the S3 objects when documents are deleted.
// ----------------------------------------------------------------------------

export type PayloadLocation = "none" | "db" | "s3";

type DocumentS3Locator = {
  id: string;
  teamId: string;
  companyId: string;
  createdAt: Date;
  s3KeyPrefix?: string | null;
};

// Root of all offloaded document objects. Every document object lives under
// the prefix of its team and company, which lets the deletion worker remove
// all of a company's (or team's) objects by prefix without enumerating keys
// from the database. The deletion queue relies on this layout staying stable.
export const PEPPOL_DOCUMENTS_S3_ROOT = "peppol-documents";

export function teamDocumentsS3Prefix(teamId: string): string {
  return `${PEPPOL_DOCUMENTS_S3_ROOT}/${teamId}/`;
}

export function companyDocumentsS3Prefix(
  teamId: string,
  companyId: string
): string {
  return `${teamDocumentsS3Prefix(teamId)}${companyId}/`;
}

// Return the persisted S3 key prefix when one already exists; otherwise derive
// the canonical prefix for a document.
export function documentS3KeyPrefix(doc: DocumentS3Locator): string {
  if (doc.s3KeyPrefix) {
    return doc.s3KeyPrefix;
  }
  const d = doc.createdAt;
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${companyDocumentsS3Prefix(doc.teamId, doc.companyId)}${yyyy}/${mm}/${dd}/${doc.id}`;
}

export function documentXmlKey(s3KeyPrefix: string): string {
  return `${s3KeyPrefix}.xml`;
}

export function documentAttachmentsKey(s3KeyPrefix: string): string {
  return `${s3KeyPrefix}.attachments.json`;
}

export function documentOriginalPayloadKey(s3KeyPrefix: string): string {
  return `${s3KeyPrefix}.original`;
}

// The attachments a parsed document carries itself, empty when it has none.
export function parsedAttachments(parsed: unknown): Attachment[] {
  if (!parsed || typeof parsed !== "object" || !("attachments" in parsed)) {
    return [];
  }
  return Array.isArray(parsed.attachments) ? parsed.attachments : [];
}

// Whether a parsed document carries any embedded attachments.
export function parsedHasAttachments(parsed: unknown): boolean {
  return parsedAttachments(parsed).length > 0;
}

// An offloaded payload must always have a stored prefix; this guards the invariant.
function requireS3KeyPrefix(doc: { s3KeyPrefix: string | null }): string {
  if (!doc.s3KeyPrefix) {
    throw new Error("Offloaded document is missing its s3KeyPrefix");
  }
  return doc.s3KeyPrefix;
}

// A payload stored in S3 stops downloading when `signal` aborts, for example
// because the client that asked for it has gone.
type ResolveOptions = { signal?: AbortSignal };

// Resolve the raw xml body based on where it lives: in this row, in S3, or
// nowhere (there was no xml).
export async function resolveDocumentXml(
  doc: { xml: string | null; xmlLocation: PayloadLocation; s3KeyPrefix: string | null },
  options: ResolveOptions = {}
): Promise<string | null> {
  switch (doc.xmlLocation) {
    case "db":
      return doc.xml;
    case "s3": {
      return await downloadTextFile(documentXmlKey(requireS3KeyPrefix(doc)), {
        timeoutMs: S3_OPERATION_TIMEOUT_MS,
        signal: options.signal,
      });
    }
    case "none":
      return null;
  }
}

// Resolve the parsed attachments based on where they live: in the parsed
// payload or in S3. Returns [] (never null) when there are none, matching the
// shape parsing produces for attachment-free documents.
export async function resolveDocumentAttachments(
  doc: { parsed: unknown; attachmentsLocation: PayloadLocation; s3KeyPrefix: string | null },
  options: ResolveOptions = {}
): Promise<Attachment[]> {
  switch (doc.attachmentsLocation) {
    case "db":
      return (doc.parsed as { attachments?: Attachment[] | null } | null)
        ?.attachments ?? [];
    case "s3": {
      const json = await downloadTextFile(
        documentAttachmentsKey(requireS3KeyPrefix(doc)),
        {
          timeoutMs: S3_OPERATION_TIMEOUT_MS,
          signal: options.signal,
        }
      );
      return JSON.parse(json) as Attachment[];
    }
    case "none":
      return [];
  }
}

// Resolve a document's xml and attachments together. The two payloads live in
// separate S3 objects, so fetch them concurrently rather than stacking the
// round-trip latencies.
export async function resolveDocumentXmlAndAttachments(
  doc: {
    xml: string | null;
    xmlLocation: PayloadLocation;
    parsed: unknown;
    attachmentsLocation: PayloadLocation;
    s3KeyPrefix: string | null;
  },
  options: ResolveOptions = {}
): Promise<{ xml: string | null; attachments: Attachment[] }> {
  const [xml, attachments] = await Promise.all([
    resolveDocumentXml(doc, options),
    resolveDocumentAttachments(doc, options),
  ]);
  return { xml, attachments };
}

export async function resolveDocumentOriginalPayload(
  doc: { originalPayloadLocation: PayloadLocation; s3KeyPrefix: string | null },
  options: ResolveOptions = {}
): Promise<Buffer | null> {
  switch (doc.originalPayloadLocation) {
    case "s3":
      return await downloadBinaryFile(
        documentOriginalPayloadKey(requireS3KeyPrefix(doc)),
        { timeoutMs: S3_OPERATION_TIMEOUT_MS, signal: options.signal }
      );
    default:
      return null;
  }
}

export async function uploadDocumentOriginalPayload(
  doc: DocumentS3Locator,
  payload: string | Uint8Array | ArrayBuffer | Blob | Response,
  containerFormat: Exclude<OriginalPayloadContainerFormat, "none"> = "pdf"
): Promise<string> {
  const s3KeyPrefix = documentS3KeyPrefix(doc);
  await uploadFile(documentOriginalPayloadKey(s3KeyPrefix), payload, {
    type: originalPayloadContentType(containerFormat),
  });
  return s3KeyPrefix;
}

export function originalPayloadFilename(
  containerFormat: OriginalPayloadContainerFormat
): string {
  return originalPayloadFilenameWithBase("original", containerFormat);
}

export function originalPayloadFilenameWithBase(
  base: string,
  containerFormat: OriginalPayloadContainerFormat
): string {
  switch (containerFormat) {
    case "pdf":
      return `${base}.pdf`;
    default:
      return base;
  }
}

function originalPayloadContentType(
  containerFormat: Exclude<OriginalPayloadContainerFormat, "none">
): string {
  switch (containerFormat) {
    case "pdf":
      return "application/pdf";
  }
}

export function hydrateDocumentParsedAttachments<T>(
  parsed: T,
  attachments: Attachment[]
): T {
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !("attachments" in parsed)
  ) {
    return parsed;
  }
  return { ...parsed, attachments };
}

// Return a copy of the parsed document with its attachments resolved from
// wherever they live, normalised so the API shape matches a never-offloaded
// document. Offloading strips an empty attachments list to null in the database;
// here an attachment-bearing document always exposes an array again, so clients
// keep reading parsed.attachments without a null check. Documents that never
// carry attachments (e.g. message-level responses) are left untouched.
export async function resolveDocumentParsedWithAttachments<T>(
  doc: { parsed: T; attachmentsLocation: PayloadLocation; s3KeyPrefix: string | null }
): Promise<T> {
  if (
    !doc.parsed ||
    typeof doc.parsed !== "object" ||
    !("attachments" in doc.parsed)
  ) {
    return doc.parsed;
  }
  const attachments =
    doc.attachmentsLocation === "s3"
      ? await resolveDocumentAttachments(doc)
      : (doc.parsed as { attachments?: Attachment[] | null }).attachments ?? [];
  return hydrateDocumentParsedAttachments(doc.parsed, attachments);
}

type OffloadedDocumentLocator = {
  emailSourceKey?: string | null;
  emailFilesKey?: string | null;
  xmlLocation: PayloadLocation;
  attachmentsLocation: PayloadLocation;
  originalPayloadLocation: PayloadLocation;
  s3KeyPrefix: string | null;
};

// Columns needed to compute the S3 keys of a document's offloaded payloads.
// The source of an email waits with its fallback, or stays with the email's content
// when its files could not be made.
export const emailSourceKey = sql<string | null>`coalesce(
  ${transmittedDocuments.emailFallback} #>> '{source,attachmentKey}',
  ${transmittedDocuments.emailContent} #>> '{preparation,source,attachmentKey}'
)`;
export const emailFilesKey = sql<string | null>`${transmittedDocuments.emailContent} #>> '{files,attachmentKey}'`;

export const offloadedDocumentSelect = {
  emailSourceKey,
  emailFilesKey,
  xmlLocation: transmittedDocuments.xmlLocation,
  attachmentsLocation: transmittedDocuments.attachmentsLocation,
  originalPayloadLocation: transmittedDocuments.originalPayloadLocation,
  s3KeyPrefix: transmittedDocuments.s3KeyPrefix,
};

// The s3KeyPrefix of each document that has at least one payload in S3. These
// are the prefixes to enqueue for background deletion when the documents are
// deleted; documents that were never offloaded have nothing in S3.
export function offloadedDocumentS3Prefixes(
  docs: OffloadedDocumentLocator[]
): string[] {
  const prefixes: string[] = [];
  for (const doc of docs) {
    if (doc.emailSourceKey) prefixes.push(doc.emailSourceKey);
    if (doc.emailFilesKey) prefixes.push(doc.emailFilesKey);
    if (!doc.s3KeyPrefix) continue;
    if (
      doc.xmlLocation === "s3" ||
      doc.attachmentsLocation === "s3" ||
      doc.originalPayloadLocation === "s3"
    ) {
      prefixes.push(doc.s3KeyPrefix);
    }
  }
  return prefixes;
}
