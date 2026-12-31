import { z } from "zod";
import "zod-openapi/extend";
import { audit } from "@core/lib/audit";
import type { McpToolContext } from "@core/lib/mcp/tools";
import { McpToolError, registerTool } from "@core/lib/mcp/tools";
import { requestPrincipal } from "@core/lib/permissions/permission-middleware";
import type { PublicTransmittedDocumentWithLabels } from "@peppol/data/transmitted-documents";
import { getTransmittedDocument } from "@peppol/data/transmitted-documents";
import { reachesCompany } from "@peppol/mcp/resource-scope";
import { createDownloadLink, DOWNLOAD_LINK_LIFETIME_MS, DOWNLOAD_LINK_PERMISSION } from "@peppol/data/document-download-links";
import { resolveDocumentAttachments } from "@peppol/data/offload/storage";
import { requireDocumentAccess } from "@peppol/mcp/documents";
import type { DocumentFileFormat } from "@peppol/utils/document-files";
import { attachmentAt, attachmentFileDetails, documentFileFormats, invoicePdfAttachment } from "@peppol/utils/document-files";
import { canRenderStoredDocument } from "@peppol/utils/stored-document-renderer";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";

// An attachment's own name and type are used instead
type DocumentFileFormatOfItsOwn = Exclude<DocumentFileFormat, "attachment">;

const MIME_TYPES: Record<DocumentFileFormatOfItsOwn, string> = {
  json: "application/json",
  package: "application/zip",
  pdf: "application/pdf",
  xml: "application/xml",
};

const FILE_EXTENSIONS: Record<DocumentFileFormatOfItsOwn, string> = {
  json: "json",
  package: "zip",
  pdf: "pdf",
  xml: "xml",
};

/** The team's document, for a credential that reaches its company. One out of reach answers as one that doesn't exist. */
const findDocument = async (context: McpToolContext, documentId: string) => {
  const document = await getTransmittedDocument(context.team.id, documentId);
  if (!document || !reachesCompany(context, DOWNLOAD_LINK_PERMISSION, document.companyId)) {
    throw new McpToolError(`There's no document ${documentId} in this team.`, "not_found");
  }

  return document;
};

const requireRenderable = async (document: PublicTransmittedDocumentWithLabels, what: string) => {
  if (!canRenderStoredDocument(document)) {
    throw new McpToolError(
      `This document can't be rendered as ${what}: its type has no rendering or its contents couldn't be read. Download its \`xml\` or \`package\` instead.`,
      "not_renderable"
    );
  }
};

/** A link that downloads the document in the format until it expires, for the user to open. The audit log records who was handed one. */
const createLink = async (
  { request, team }: McpToolContext,
  document: PublicTransmittedDocumentWithLabels,
  format: DocumentFileFormat,
  attachmentIndex?: number
) => {
  const { expiresAt, id, url } = await createDownloadLink({
    attachmentIndex,
    documentId: document.id,
    format,
    principal: requestPrincipal(request, request.var.user, team.id),
    teamId: team.id,
  });
  await audit(request, {
    action: "create",
    metadata: {
      ...(attachmentIndex === undefined ? {} : { attachmentIndex }),
      documentId: document.id,
      expiresAt: expiresAt.toISOString(),
      format,
    },
    objectId: id,
    objectType: "peppol.document_download_link",
    subsystem: "peppol.mcp",
    teamId: team.id,
  });

  return { expiresAt, url };
};

// The sender decides how many attachments there are and how long their names and descriptions are, so the
// list is bounded to keep the result well within the size a tool hands back
const LISTED_ATTACHMENTS = 20;
const LISTED_TEXT_LENGTH = 200;

const shortened = (text: string | null | undefined) => {
  // Control characters are dropped, since JSON writes each as six characters, which would let the list
  // outgrow that size however short its texts are
  const printable = text?.replace(/\p{Cc}/gu, "");

  return printable && printable.length > LISTED_TEXT_LENGTH ? `${printable.slice(0, LISTED_TEXT_LENGTH - 1)}…` : printable;
};

/**
 * The attachments that can be downloaded, by the `index` the `attachment` format takes: enough for the
 * model to tell them apart and offer one, without their contents. Past the first ones, `attachmentCount`
 * says how many there are.
 */
const listAttachments = (attachments: Attachment[]) => {
  const listed = attachments.flatMap(({ description, embeddedDocument, filename, id, mimeCode }, index) => {
    const listedDescription = shortened(description);

    return embeddedDocument
      ? [
          {
            ...(listedDescription ? { description: listedDescription } : {}),
            filename: shortened(filename),
            id: shortened(id),
            index,
            mimeType: shortened(mimeCode),
          },
        ]
      : [];
  });
  if (listed.length === 0) {
    return {};
  }

  return {
    ...(listed.length > LISTED_ATTACHMENTS ? { attachmentCount: listed.length } : {}),
    attachments: listed.slice(0, LISTED_ATTACHMENTS),
  };
};

const requireXml = (document: PublicTransmittedDocumentWithLabels) => {
  if (document.xmlLocation === "none" || (document.xmlLocation === "db" && !document.xml)) {
    throw new McpToolError("This document has no XML: it wasn't exchanged as UBL. Download its `json` or `package` instead.", "not_available");
  }
};

registerTool({
  // It changes nothing in the team, so a client may call it without asking; the link it hands out can be opened
  // anywhere without signing in, which is what openWorldHint says
  annotations: { openWorldHint: true, readOnlyHint: true },
  description: `Get a link that downloads a document as a file, for the user to open. \`pdf\` is the invoice or credit note as a PDF: the one its sender attached (the one named or described as the invoice when there are several, else the first), or a rendering of the document when none is attached. The result's \`pdfSource\` says which (\`attachment\` or \`rendered\`), and for an attached one, \`pdfMatch\` says how it was picked: \`generated\` (made from the document when it was sent), \`named\` (named or described as the invoice), \`only\` (the only PDF attached) or \`first\` (the first of several, none named as the invoice), so you can tell the user and offer the other attachments. \`xml\` is the UBL as it went over the Peppol network; \`json\` is its metadata and parsed contents; \`package\` is a zip of everything stored for it (JSON, XML, original attachments and a generated PDF); and \`attachment\` is one of its attachments as its sender attached it, named by \`attachment\`. When the document has attachments, a \`pdf\` or \`attachment\` result lists them by \`index\` (the first ${LISTED_ATTACHMENTS}, with \`attachmentCount\` when there are more), so you can offer the user another attachment when the one you got isn't what they wanted. Give the user the \`url\`: it works for ${DOWNLOAD_LINK_LIFETIME_MS / 60_000} minutes, without signing in, for anyone who has it. Use get_document to read the document yourself.`,
  handler: async (context, { attachment, documentId, format }) => {
    if ((format === "attachment") !== (attachment !== undefined)) {
      throw new McpToolError("`attachment` names the attachment to download with the `attachment` format, and goes with no other format.", "invalid_input");
    }

    await requireDocumentAccess(context.team);
    const document = await findDocument(context, documentId);
    // Only these formats choose among the attachments, so the others neither read them nor fail when they can't be read
    const stored = format === "attachment" || format === "pdf" ? await resolveDocumentAttachments(document) : [];
    const listed = listAttachments(stored);

    if (format === "attachment") {
      const chosen = attachmentAt(stored, attachment!);
      if (!chosen) {
        throw new McpToolError(
          `This document has no attachment ${attachment} to download. Call download_document with the \`pdf\` format to list the ones it has.`,
          "not_found"
        );
      }

      const { contentType, filename } = attachmentFileDetails(chosen, attachment!);
      const { expiresAt, url } = await createLink(context, document, format, attachment);

      return { attachment, ...listed, documentId: document.id, expiresAt, filename, format, mimeType: contentType, url };
    }

    const pdfAttachment = format === "pdf" ? invoicePdfAttachment(document, stored) : null;
    if (format === "pdf" && !pdfAttachment) {
      await requireRenderable(document, "a PDF");
    } else if (format === "xml") {
      requireXml(document);
    }

    const { expiresAt, url } = await createLink(context, document, format);

    return {
      ...(pdfAttachment ? { attachment: pdfAttachment.index } : {}),
      ...listed,
      documentId: document.id,
      expiresAt,
      filename: `${document.id}.${FILE_EXTENSIONS[format]}`,
      format,
      mimeType: MIME_TYPES[format],
      ...(pdfAttachment ? { pdfMatch: pdfAttachment.match } : {}),
      ...(format === "pdf" ? { pdfSource: pdfAttachment ? "attachment" : "rendered" } : {}),
      url,
    };
  },
  input: z.object({
    attachment: z.number().int().min(0).optional().openapi({
      description: "With the `attachment` format: the attachment to download, by its `index` in the `attachments` a download_document result lists.",
    }),
    documentId: z.string().openapi({
      description: "The document's ID, as search_documents returns it.",
    }),
    format: z.enum(documentFileFormats).openapi({
      description: "The file to download: `pdf`, `xml`, `json`, `package` or `attachment`.",
    }),
  }),
  name: "download_document",
  permissions: [DOWNLOAD_LINK_PERMISSION],
  resourceScoped: true,
  title: "Download a document",
});
