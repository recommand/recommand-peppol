import { type AuthenticatedTeamContext, type AuthenticatedUserContext } from "@core/lib/auth-middleware";
import { getTransmittedDocumentsByIds } from "@peppol/data/transmitted-documents";
import { type CompanyAccessContext, requireDocumentAccess, requireIntegrationSupportedTeamAccess, requirePermission, reachableCompanyIds } from "@peppol/utils/auth-middleware";
import { Server, type Context } from "@recommand/lib/api";
import { zodValidator } from "@recommand/lib/zod-validator";
import { actionFailure } from "@recommand/lib/utils";
import { describeRoute } from "hono-openapi";
import { z } from "zod";
import { buildDocumentsArchive } from "./archive";
import { exportOutputTypeSchema, pdfGenerationModeSchema, renderLanguageSchema } from "./shared";

const server = new Server();

const bulkExportParamSchema = z.object({
  teamId: z.string(),
});

const bulkExportJsonBodySchema = z.object({
  documentIds: z.array(z.string()).min(1).max(200),
  outputType: exportOutputTypeSchema,
  generatePdf: pdfGenerationModeSchema.default("never"),
  language: renderLanguageSchema,
});

type BulkExportContext = Context<
  AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext,
  string,
  {
    in: {
      param: z.input<typeof bulkExportParamSchema>;
      json: z.input<typeof bulkExportJsonBodySchema>;
    };
    out: {
      param: z.infer<typeof bulkExportParamSchema>;
      json: z.infer<typeof bulkExportJsonBodySchema>;
    };
  }
>;

const _bulkExport = server.post(
  "/:teamId/documents/bulk-export",
  requireIntegrationSupportedTeamAccess(),
  requireDocumentAccess(),
  requirePermission("exchange.documents.export", { company: "filtered" }),
  describeRoute({ hide: true }),
  zodValidator("param", bulkExportParamSchema),
  zodValidator("json", bulkExportJsonBodySchema),
  async (c: BulkExportContext) => {
    try {
      const { documentIds, outputType, generatePdf, language } = c.req.valid("json");
      const documents = await getTransmittedDocumentsByIds(c.var.team.id, documentIds, reachableCompanyIds(c) ?? undefined);

      if (documents.length === 0) {
        return c.json(actionFailure("No documents found"), 400);
      }

      const zipBuffer = await buildDocumentsArchive(documents, {
        outputType,
        generatePdf,
        language,
      });

      c.header("Content-Type", "application/zip");
      c.header("Content-Disposition", `attachment; filename="documents-selection.zip"`);

      return c.body(new Uint8Array(zipBuffer));
    } catch (error) {
      if (error instanceof Error && error.message === "Some documents were not found") {
        return c.json(actionFailure("Document not found"), 404);
      }

      return c.json(actionFailure("Failed to export documents"), 500);
    }
  }
);

export type BulkExport = typeof _bulkExport;

export default server;
