import { Server, type Context } from "@recommand/lib/api";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { actionFailure } from "@recommand/lib/utils";
import type { UnofficialStatusCode } from "hono/utils/http-status";
import type { AuthenticatedTeamContext, AuthenticatedUserContext } from "@core/lib/auth-middleware";
import { describeRoute } from "hono-openapi";
import { describeErrorResponse } from "@core/lib/api-docs";
import { getTransmittedDocument } from "@peppol/data/transmitted-documents";
import { type CompanyAccessContext, requireDocumentAccess, requireIntegrationSupportedTeamAccess, requirePermission, documentCompany } from "@peppol/utils/auth-middleware";
import { renderLanguageSchema } from "./shared";
import { documentPdfDownload } from "@peppol/utils/document-files";

const server = new Server();

const downloadPdfRouteDescription = describeRoute({
    hide: true,
    operationId: "downloadPdf",
    description: "Download a document's PDF: the one its sender attached, a zip of them when the sender attached several, or a rendering when none is attached. The response is `application/pdf` or `application/zip`, not JSON.",
    summary: "Download Document PDF",
    tags: ["Documents"],
    responses: {
        "200": {
            description: "Successfully downloaded the PDF",
            content: {
                "application/pdf": {
                    schema: {
                        type: "string",
                        format: "binary",
                    },
                },
                "application/zip": {
                    schema: {
                        type: "string",
                        format: "binary",
                    },
                },
            },
            headers: {
                "Content-Disposition": {
                    description: "Offers the file as a download named after the document.",
                    schema: {
                        type: "string",
                    },
                },
            },
        },
        ...describeErrorResponse(404, "Document not found"),
        ...describeErrorResponse(422, "This document has no PDF attached, and its type can't be rendered as one"),
        ...describeErrorResponse(500, "Failed to download PDF"),
    },
});

const downloadPdfParamSchema = z.object({
    teamId: z.string(),
    documentId: z.string(),
});

const downloadPdfQuerySchema = z.object({
    language: renderLanguageSchema,
});

type DownloadPdfContext = Context<AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext, string, { in: { param: z.input<typeof downloadPdfParamSchema>, query: z.input<typeof downloadPdfQuerySchema> }, out: { param: z.infer<typeof downloadPdfParamSchema>, query: z.infer<typeof downloadPdfQuerySchema> } }>;

// Answers a request whose client has gone, as the proxy in front logs it. Nobody receives it.
const CLIENT_CLOSED_REQUEST = 499 as UnofficialStatusCode;

/**
 * The document's PDF, for the app's documents list: the one its sender attached, a zip of them when the
 * sender attached several, or a rendering when none is attached.
 */
const _downloadPdf = server.get(
    "/:teamId/documents/:documentId/downloadPdf",
    requireIntegrationSupportedTeamAccess(),
    requireDocumentAccess(),
    requirePermission("exchange.documents.read", { company: documentCompany }),
    downloadPdfRouteDescription,
    zodValidator("param", downloadPdfParamSchema),
    zodValidator("query", downloadPdfQuerySchema),
    async (c: DownloadPdfContext) => {
        // Aborts when the client disconnects, so a PDF nobody waits for anymore isn't rendered
        const signal = c.req.raw.signal;
        try {
            signal.throwIfAborted();
            const { documentId } = c.req.valid("param");
            const { language } = c.req.valid("query");
            const document = await getTransmittedDocument(c.var.team.id, documentId);

            if (!document) {
                return c.json(actionFailure("Document not found"), 404);
            }

            const file = await documentPdfDownload(document, { language, signal });
            if (!file) {
                return c.json(actionFailure("This document has no PDF attached, and its type can't be rendered as one"), 422);
            }

            c.header("Content-Type", file.contentType);
            c.header("Content-Disposition", `attachment; filename="${file.filename}"`);

            return c.body(file.body);
        } catch (error) {
            if (signal.aborted) {
                return c.body(null, CLIENT_CLOSED_REQUEST);
            }
            console.error("Failed to download document PDF:", error);
            return c.json(actionFailure("Failed to download PDF"), 500);
        }
    },
);

export type DownloadPdf = typeof _downloadPdf;

export default server;
