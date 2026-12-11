import { z } from "zod";
import "zod-openapi/extend";
import { audit } from "@core/lib/audit";
import type { McpToolContext } from "@core/lib/mcp/tools";
import { McpToolError, registerTool } from "@core/lib/mcp/tools";
import { requestPrincipal } from "@core/lib/permissions/permission-middleware";
import type { PublicTransmittedDocumentWithLabels } from "@peppol/data/transmitted-documents";
import { getTransmittedDocument } from "@peppol/data/transmitted-documents";
import { createDownloadLink, DOWNLOAD_LINK_LIFETIME_MS, DOWNLOAD_LINK_PERMISSION } from "@peppol/data/document-download-links";
import { requireDocumentAccess } from "@peppol/mcp/documents";
import type { DocumentFileFormat } from "@peppol/utils/document-files";
import { attachedPdf, documentFileFormats } from "@peppol/utils/document-files";
import { canRenderStoredDocument } from "@peppol/utils/document-renderer";

const MIME_TYPES: Record<DocumentFileFormat, string> = {
  json: "application/json",
  package: "application/zip",
  pdf: "application/pdf",
  xml: "application/xml",
};

const FILE_EXTENSIONS: Record<DocumentFileFormat, string> = {
  json: "json",
  package: "zip",
  pdf: "pdf",
  xml: "xml",
};

const findDocument = async (teamId: string, documentId: string) => {
  const document = await getTransmittedDocument(teamId, documentId);
  if (!document) {
    throw new McpToolError(`There's no document ${documentId} in this team.`, "not_found");
  }

  return document;
};

const requireRenderable = async (document: PublicTransmittedDocumentWithLabels, what: string) => {
  if (!(await canRenderStoredDocument(document))) {
    throw new McpToolError(
      `This document can't be rendered as ${what}: its type has no rendering or its contents couldn't be read. Download its \`xml\` or \`package\` instead.`,
      "not_renderable"
    );
  }
};

/** A link that downloads the document in the format until it expires, for the user to open. The audit log records who was handed one. */
const createLink = async ({ request, team }: McpToolContext, document: PublicTransmittedDocumentWithLabels, format: DocumentFileFormat) => {
  const { expiresAt, id, url } = await createDownloadLink({
    documentId: document.id,
    format,
    principal: requestPrincipal(request, request.var.user, team.id),
    teamId: team.id,
  });
  await audit(request, {
    action: "create",
    metadata: { documentId: document.id, expiresAt: expiresAt.toISOString(), format },
    objectId: id,
    objectType: "peppol.document_download_link",
    subsystem: "peppol.mcp",
    teamId: team.id,
  });

  return { expiresAt, url };
};

const requireXml = (document: PublicTransmittedDocumentWithLabels) => {
  if (document.xmlLocation === "none" || (document.xmlLocation === "db" && !document.xml)) {
    throw new McpToolError("This document has no XML: it wasn't exchanged as UBL. Download its `json` or `package` instead.", "not_available");
  }
};

registerTool({
  annotations: { openWorldHint: false, readOnlyHint: true },
  description: `Get a link that downloads a document as a file, for the user to open: \`pdf\` is the PDF attached to it (the first, when there are several), usually the invoice as its sender issued it, or a rendering of the document when none is attached, and the result's \`pdfSource\` says which (\`attachment\` or \`rendered\`); \`xml\` is the UBL as it went over the Peppol network; \`json\` is its metadata and parsed contents; and \`package\` is a zip of everything stored for it (JSON, XML, original attachments and a rendered PDF). Give the user the \`url\`: it works for ${DOWNLOAD_LINK_LIFETIME_MS / 60_000} minutes, without signing in, for anyone who has it. Use get_document to read the document yourself.`,
  handler: async (context, { documentId, format }) => {
    await requireDocumentAccess(context.team);
    const document = await findDocument(context.team.id, documentId);
    let pdfSource: "attachment" | "rendered" | undefined;
    if (format === "pdf") {
      pdfSource = (await attachedPdf(document)) ? "attachment" : "rendered";
      if (pdfSource === "rendered") {
        await requireRenderable(document, "a PDF");
      }
    } else if (format === "xml") {
      requireXml(document);
    }

    const { expiresAt, url } = await createLink(context, document, format);

    return {
      ...(pdfSource && { pdfSource }),
      documentId: document.id,
      expiresAt,
      filename: `${document.id}.${FILE_EXTENSIONS[format]}`,
      format,
      mimeType: MIME_TYPES[format],
      url,
    };
  },
  input: z.object({
    documentId: z.string().openapi({
      description: "The document's ID, as search_documents returns it.",
    }),
    format: z.enum(documentFileFormats).openapi({
      description: "The file to download: `pdf`, `xml`, `json` or `package`.",
    }),
  }),
  name: "download_document",
  permissions: [DOWNLOAD_LINK_PERMISSION],
  title: "Download a document",
});
