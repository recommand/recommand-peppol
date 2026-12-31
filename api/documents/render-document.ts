import { requireDocumentAccess, requirePermission, requireTeamAccess, documentCompany } from "@peppol/utils/auth-middleware";
import { Server, type Context } from "@recommand/lib/api";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import {
  type AuthenticatedTeamContext,
  type AuthenticatedUserContext,
} from "@core/lib/auth-middleware";
import { describeRoute } from "hono-openapi";
import {
  getTransmittedDocument,
} from "@peppol/data/transmitted-documents";
import type { CompanyAccessContext } from "@peppol/utils/auth-middleware";
import { documentHtmlResponse } from "@peppol/utils/document-renderer";
import { renderDocumentHtml, renderDocumentPdf } from "@peppol/utils/stored-document-renderer";
import { describeErrorResponse } from "@core/lib/api-docs";
import { renderLanguageSchema } from "./shared";

const server = new Server();

const renderDocumentRouteDescription = describeRoute({
  operationId: "renderDocument",
  description: "Render a stored document as a human-readable page. Ask for `html` to embed the preview in your own interface, or `pdf` to hand the recipient something to file or print. The rendering is generated from the document's contents in the built-in layout, so it is a readable presentation of the data rather than the sender's own layout; a document the sender attached a PDF to carries that PDF as an attachment instead. A document sent with `pdfGeneration` keeps the PDF that was generated then: `pdf` returns it, in the custom template it was sent with if there was one, while `html` always uses the built-in layout. Its labels, code names, dates and amounts are in `language`. Document types that have no rendering, and documents whose contents could not be parsed, fail with a 500.",
  summary: "Render Document Preview",
  tags: ["Documents"],
  responses: {
    [200]: {
      description: "Successfully rendered the document",
      content: {
        "text/html": {
          schema: {
            type: "string",
          },
        },
        "application/pdf": {
          schema: {
            type: "string",
            format: "binary",
          },
        },
      },
      headers: {
        "Content-Disposition": {
          description: "Offers a PDF as a download named after the document. Not sent with HTML.",
          schema: {
            examples: ["attachment; filename=\"doc_01JQZ8X0M4T7RB6K9V2NDHW3PA.pdf\""],
            type: "string",
          },
        },
      },
    },
    ...describeErrorResponse(404, "Document not found"),
    ...describeErrorResponse(500, "Failed to render document"),
  },
});

const renderFormatSchema = z.enum(["html", "pdf"]).openapi({
  description: "The format a stored document is rendered as.",
  ref: "RenderFormat",
});

const renderDocumentParamSchema = z.object({
  documentId: z.string().openapi({
    description: "The ID of the document to render",
  }),
  type: renderFormatSchema.openapi({
    description: "The type of the document to render",
    examples: ["html"],
  }),
});

const renderDocumentParamSchemaWithTeamId = renderDocumentParamSchema.extend({
  teamId: z.string(),
});

const renderDocumentQuerySchema = z.object({
  language: renderLanguageSchema,
});

const renderDocumentQuerySchemaWithLayout = renderDocumentQuerySchema.extend({
  // What the preview shows, also for a document that keeps the PDF generated when it was sent
  layout: z.enum(["built-in"]).optional(),
});

type RenderDocumentContext = Context<
  AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext,
  string,
  {
    in: {
      param: z.input<typeof renderDocumentParamSchemaWithTeamId>;
      query: z.input<typeof renderDocumentQuerySchemaWithLayout>;
    };
    out: {
      param: z.infer<typeof renderDocumentParamSchemaWithTeamId>;
      query: z.infer<typeof renderDocumentQuerySchemaWithLayout>;
    };
  }
>;

const _renderDocumentMinimal = server.get(
  "/documents/:documentId/render/:type",
  requireTeamAccess(),
  requireDocumentAccess(),
  requirePermission("exchange.documents.read", { company: documentCompany }),
  renderDocumentRouteDescription,
  zodValidator("param", renderDocumentParamSchema),
  zodValidator("query", renderDocumentQuerySchema),
  _renderDocumentImplementation,
);

const _renderDocument = server.get(
  "/:teamId/documents/:documentId/render/:type",
  requireTeamAccess(),
  requireDocumentAccess(),
  requirePermission("exchange.documents.read", { company: documentCompany }),
  describeRoute({ hide: true }),
  zodValidator("param", renderDocumentParamSchemaWithTeamId),
  zodValidator("query", renderDocumentQuerySchemaWithLayout),
  _renderDocumentImplementation,
);

async function _renderDocumentImplementation(c: RenderDocumentContext) {
  try {
    const { documentId, type } = c.req.valid("param");
    const { language, layout } = c.req.valid("query");
    const document = await getTransmittedDocument(c.var.team.id, documentId);

    if (!document) {
      return c.json(actionFailure("Document not found"), 404);
    }

    if (type === "html") {
      const html = await renderDocumentHtml(document, { language });
      return documentHtmlResponse(c, html);
    } else if (type === "pdf") {
      const pdf = await renderDocumentPdf(document, { language, builtInLayout: layout === "built-in" });
      c.header("Content-Type", "application/pdf");
      c.header("Content-Disposition", `attachment; filename="${documentId}.pdf"`);
      return c.body(new Uint8Array(pdf));
    } else {
      return c.json(actionFailure("Invalid document type"), 400);
    }
  } catch (error) {
    console.error("Failed to render document HTML:", error);
    return c.json(actionFailure("Failed to render document"), 500);
  }
}

export type RenderDocument =
  | typeof _renderDocument
  | typeof _renderDocumentMinimal;

export default server;


