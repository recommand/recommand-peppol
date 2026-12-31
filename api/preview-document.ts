import type {
  AuthenticatedTeamContext,
  AuthenticatedUserContext,
} from "@core/lib/auth-middleware";
import { documentRenderContext } from "@peppol/utils/document-render-context";
import { resolveDocumentLanguage } from "@peppol/data/document-language";
import { getSendingCompanyIdentifier } from "@peppol/data/company-identifiers";
import {
  type CompanyAccessContext,
  requireIntegrationSupportedCompanyAccess,
  requirePermission,
  requireTransactionEntitlement,
} from "@peppol/utils/auth-middleware";
import {
  DocumentType,
  sendDocumentSchema,
} from "@peppol/utils/parsing/send-document";
import { documentHtmlResponse } from "@peppol/utils/document-renderer";
import { prepareJsonDocument } from "@peppol/utils/pipelines/sending/prepare-json-document";
import { InvalidTemplateError } from "@peppol/utils/tailwind-pdf";
import { getDocumentType } from "@peppol/utils/type-repository/document-types";
import { Server, type Context } from "@recommand/lib/api";
import { actionFailure } from "@recommand/lib/utils";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { ulid } from "ulid";
import { z } from "zod";
import "zod-openapi/extend";

const server = new Server();

const previewDocumentParamSchema = z.object({
  companyId: z.string().openapi({
    description: "The ID of the company that would send the document",
  }),
  type: z.enum(["html"]),
});

type PreviewDocumentContext = Context<
  AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext,
  string,
  {
    in: {
      param: z.input<typeof previewDocumentParamSchema>;
      json: z.input<typeof sendDocumentSchema>;
    };
    out: {
      param: z.infer<typeof previewDocumentParamSchema>;
      json: z.infer<typeof sendDocumentSchema>;
    };
  }
>;

const _previewDocument = server.post(
  "/:companyId/previewDocument/render/:type",
  requireIntegrationSupportedCompanyAccess(),
  requireTransactionEntitlement(),
  requirePermission("exchange.documents.generate"),
  describeRoute({ hide: true }),
  zodValidator("param", previewDocumentParamSchema),
  zodValidator("json", sendDocumentSchema),
  _previewDocumentImplementation,
);

async function _previewDocumentImplementation(c: PreviewDocumentContext) {
  try {
    const { type: outputType } = c.req.valid("param");
    if (outputType !== "html") {
      return c.json(actionFailure("Invalid preview type"), 400);
    }

    const input = c.req.valid("json");
    if (input.documentType === DocumentType.XML) {
      return c.json(
        actionFailure("Preview not available for raw XML documents."),
        400,
      );
    }

    let recipientAddress = input.recipient ?? "0000:0000";
    if (!recipientAddress.includes(":")) {
      recipientAddress = `0208:${recipientAddress.replace(/[^0-9]/g, "")}`;
    }
    const senderIdentifier = await getSendingCompanyIdentifier(c.var.company, recipientAddress);
    const senderAddress = `${senderIdentifier.scheme}:${senderIdentifier.identifier}`;

    const documentId = `draft_${ulid()}`;
    const language = await resolveDocumentLanguage({ requested: input.language, teamId: c.var.team.id });
    const prepared = await prepareJsonDocument({
      input: { ...input, pdfGeneration: undefined },
      company: c.var.company,
      senderAddress,
      recipientAddress,
      documentId,
      language,
      wrapContainer: false,
    });
    const documentType = getDocumentType(prepared.type);
    if (!documentType) {
      return c.json(
        actionFailure("Preview not available for this document."),
        400,
      );
    }

    // The layout the generated PDF would get, as HTML
    const template = input.pdfGeneration?.enabled && documentType.pdfGeneration
      ? input.pdfGeneration.template
      : undefined;

    return documentHtmlResponse(
      c,
      await documentType.render(
        prepared.parsed,
        { format: "html", template },
        await documentRenderContext(documentId, language),
      ),
    );
  } catch (error) {
    if (error instanceof InvalidTemplateError) {
      return c.json(actionFailure({ "pdfGeneration.template": error.problems }), 400);
    }
    return c.json(
      actionFailure(
        error instanceof Error ? error.message : "Failed to render preview",
      ),
      400,
    );
  }
}

export type PreviewDocument = typeof _previewDocument;
export default server;
