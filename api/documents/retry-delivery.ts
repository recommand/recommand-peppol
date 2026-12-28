import { Server, type Context } from "@recommand/lib/api";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { describeRoute } from "hono-openapi";
import { describeErrorResponse, describeSuccessResponse, describeValidationErrorResponse } from "@core/lib/api-docs";
import { deliveryResponse } from "./shared";
import { createMiddleware } from "hono/factory";
import { and, eq } from "drizzle-orm";
import { db } from "@recommand/db";
import { idempotent, markRefused } from "@core/lib/idempotency";
import type { AuthenticatedTeamContext, AuthenticatedUserContext } from "@core/lib/auth-middleware";
import { getCompanyById } from "@peppol/data/companies";
import { getExtendedTeam } from "@peppol/data/teams";
import { retryDocumentDelivery, type RetryStarter } from "@peppol/data/deliveries/retry";
import { documentDeliveries, transmittedDocuments } from "@peppol/db/schema";
import { storedEmailContent } from "@peppol/data/deliveries/email-content";
import {
  type CompanyAccessContext,
  documentCompany,
  requireCompanyVerificationForStrictTeams,
  requireDocumentAccess,
  requireIntegrationSupportedTeamAccess,
  requirePermission,
  requireTransactionEntitlement,
} from "@peppol/utils/auth-middleware";

// Sends one delivery of an outgoing document again, as a new delivery of the same
// document (see data/deliveries/retry). The Console's Retry actions use
// it. Left out of the public API: it is reachable with the team's usual
// authentication, but use outside the Console is not supported.

const server = new Server();

const paramSchema = z.object({
  documentId: z.string().min(1),
  deliveryId: z.string().min(1),
});
const paramSchemaWithTeamId = paramSchema.extend({ teamId: z.string() });

type RetryContext = Context<
  AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext,
  string,
  { in: { param: z.input<typeof paramSchemaWithTeamId> }; out: { param: z.infer<typeof paramSchemaWithTeamId> } }
>;

/**
 * The company the document was sent for, and its team with the extension that says
 * whether it is a playground, for the entitlement and verification checks that
 * follow, as the send's company access sets them.
 */
const loadDocumentCompany = () =>
  createMiddleware<AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext>(async (c, next) => {
    const documentId = c.req.param("documentId");
    const [document] = documentId
      ? await db
          .select({ companyId: transmittedDocuments.companyId })
          .from(transmittedDocuments)
          .where(and(eq(transmittedDocuments.id, documentId), eq(transmittedDocuments.teamId, c.var.team.id)))
          .limit(1)
      : [];
    const company = document ? await getCompanyById(document.companyId) : null;
    const team = company ? await getExtendedTeam(company.teamId) : null;
    if (!company || !team) {
      return c.json(actionFailure("Document not found"), 404);
    }
    c.set("team", team);
    c.set("company", company);
    await next();
  });

// One key holds for the delivery it retries, so the same key cannot retry another.
const retryOnce = idempotent({
  documentationUrl: "https://docs.recommand.eu/docs/sending-invoices#retry-safely",
  scope: (c) => `peppol.retry_delivery:${c.req.param("documentId") ?? ""}:${c.req.param("deliveryId") ?? ""}`,
});

// After team and document access, which each route names itself.
const middleware = [
  requirePermission("exchange.documents.send", { company: documentCompany }),
  loadDocumentCompany(),
  requireTransactionEntitlement(),
  requireCompanyVerificationForStrictTeams(),
] as const;

const retryDeliveryRouteDescription = describeRoute({
  hide: true,
  operationId: "retryDelivery",
  summary: "Retry a delivery",
  description: "Sends an outgoing document again over the channel of one of its deliveries, to the same address, as a new delivery of the same document. Takes an `Idempotency-Key`.",
  tags: ["Documents"],
  responses: {
    ...describeSuccessResponse("The new delivery, which can be `failed` when the channel refused it", z.object({
      documentId: z.string().openapi({ description: "The document that was sent again." }),
      delivery: deliveryResponse,
    })),
    ...describeValidationErrorResponse("Invalid document or delivery ID"),
    ...describeErrorResponse(404, "Document or delivery not found"),
    ...describeErrorResponse(409, "The delivery cannot be retried right now, or a request with the same `Idempotency-Key` is still running"),
    ...describeErrorResponse(422, "The document has no stored content to send again, or its email's attachments cannot be made"),
    ...describeErrorResponse(503, "The email's attachments cannot be read or made right now"),
  },
});

const _retryDeliveryMinimal = server.post(
  "/documents/:documentId/deliveries/:deliveryId/retry",
  requireIntegrationSupportedTeamAccess(),
  requireDocumentAccess(),
  ...middleware,
  retryDeliveryRouteDescription,
  zodValidator("param", paramSchema),
  retryOnce,
  retryDeliveryImplementation
);

const _retryDelivery = server.post(
  "/:teamId/documents/:documentId/deliveries/:deliveryId/retry",
  requireIntegrationSupportedTeamAccess(),
  requireDocumentAccess(),
  ...middleware,
  describeRoute({ hide: true }),
  zodValidator("param", paramSchemaWithTeamId),
  retryOnce,
  retryDeliveryImplementation
);

function starterOf(c: RetryContext): RetryStarter {
  const apiKey = c.var.apiKey;
  if (apiKey) {
    return { kind: "apiKey", apiKeyId: apiKey.id, userId: c.var.user?.id ?? null };
  }
  return { kind: "member", userId: c.var.user.id };
}

async function retryDeliveryImplementation(c: RetryContext) {
  const { documentId, deliveryId } = c.req.valid("param");
  const team = c.var.team as Awaited<ReturnType<typeof getExtendedTeam>> & {};
  const result = await retryDocumentDelivery({
    teamId: team.id,
    documentId,
    deliveryId,
    company: c.var.company,
    team: { isPlayground: team.isPlayground ?? false, useTestNetwork: team.useTestNetwork ?? false },
    starter: starterOf(c),
  });
  switch (result.kind) {
    case "not_found":
      markRefused(c);
      return c.json(actionFailure("Delivery not found"), 404);
    case "not_retryable":
      markRefused(c);
      return c.json(
        {
          ...actionFailure(
            result.reason === "being_checked"
              ? "This delivery is still being checked and cannot be retried yet."
              : "A later delivery to the same address is still being checked."
          ),
          code: "delivery_not_retryable",
          context: { status: result.status, reason: result.reason },
        },
        409
      );
    case "no_content":
      markRefused(c);
      return c.json(actionFailure("The document has no stored content to send again."), 422);
    case "email_not_prepared":
      markRefused(c);
      return c.json(
        typeof result.error === "string" ? actionFailure(result.error) : actionFailure(result.error),
        result.status
      );
    case "retried":
      return c.json(actionSuccess({ documentId: result.documentId, delivery: result.delivery }));
  }
}

// What a retry would send, for the Console's dialog to say so before anyone confirms.
// Today only whether an email retry has the sender's own subject, body and files, or
// only the defaults because the document was sent before those were kept. The content
// itself is not returned.
type RetryPreviewContext = Context<
  AuthenticatedUserContext & AuthenticatedTeamContext,
  string,
  { in: { param: z.input<typeof paramSchemaWithTeamId> }; out: { param: z.infer<typeof paramSchemaWithTeamId> } }
>;

const retryPreviewRouteDescription = describeRoute({
  hide: true,
  operationId: "previewDeliveryRetry",
  summary: "Preview retrying a delivery",
  description: "What retrying the delivery would send. Sends nothing.",
  tags: ["Documents"],
  responses: {
    ...describeSuccessResponse("What a retry would send", z.object({
      defaultEmailContent: z.boolean().openapi({ description: "Whether an email retry would use the default content, because the document was sent before its own was kept. Always false for a Peppol delivery." }),
    })),
    ...describeValidationErrorResponse("Invalid document or delivery ID"),
    ...describeErrorResponse(404, "Document or delivery not found"),
  },
});

const _retryPreviewMinimal = server.get(
  "/documents/:documentId/deliveries/:deliveryId/retry",
  requireIntegrationSupportedTeamAccess(),
  requireDocumentAccess(),
  requirePermission("exchange.documents.send", { company: documentCompany }),
  retryPreviewRouteDescription,
  zodValidator("param", paramSchema),
  retryPreviewImplementation
);

const _retryPreview = server.get(
  "/:teamId/documents/:documentId/deliveries/:deliveryId/retry",
  requireIntegrationSupportedTeamAccess(),
  requireDocumentAccess(),
  requirePermission("exchange.documents.send", { company: documentCompany }),
  describeRoute({ hide: true }),
  zodValidator("param", paramSchemaWithTeamId),
  retryPreviewImplementation
);

async function retryPreviewImplementation(c: RetryPreviewContext) {
  const { documentId, deliveryId } = c.req.valid("param");
  const [found] = await db
    .select({
      channel: documentDeliveries.channel,
      emailContent: transmittedDocuments.emailContent,
      emailFallback: transmittedDocuments.emailFallback,
    })
    .from(documentDeliveries)
    .innerJoin(transmittedDocuments, eq(transmittedDocuments.id, documentDeliveries.transmittedDocumentId))
    .where(
      and(
        eq(documentDeliveries.id, deliveryId),
        eq(documentDeliveries.transmittedDocumentId, documentId),
        eq(transmittedDocuments.teamId, c.var.team.id)
      )
    )
    .limit(1);
  if (!found) {
    return c.json(actionFailure("Delivery not found"), 404);
  }
  return c.json(
    actionSuccess({
      defaultEmailContent: found.channel === "email" && storedEmailContent(found) === null,
    })
  );
}

export type RetryDelivery =
  | typeof _retryDelivery
  | typeof _retryDeliveryMinimal
  | typeof _retryPreview
  | typeof _retryPreviewMinimal;

export default server;
