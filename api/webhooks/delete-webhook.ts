import { Server, type Context } from "@recommand/lib/api";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { irreversible } from "@peppol/utils/openapi";
import { describeErrorResponse, describeSuccessResponse } from "@core/lib/api-docs";
import { type CompanyAccessContext, requirePermission, requireTeamAccess, webhookCompany, succeedWhenNotFound } from "@peppol/utils/auth-middleware";
import { type AuthenticatedUserContext, type AuthenticatedTeamContext } from "@core/lib/auth-middleware";
import { deleteWebhook } from "@peppol/data/webhooks";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { audit } from "@core/lib/audit";

const server = new Server();

const deleteWebhookRouteDescription = describeRoute({
    operationId: "deleteWebhook",
    ...irreversible,
    description: "Stop delivering events to this endpoint and remove it. Deleting an ID that does not exist also succeeds, so the call is safe to repeat. Deliveries already in flight may still arrive.",
    summary: "Delete Webhook",
    tags: ["Webhooks"],
    responses: {
        ...describeSuccessResponse("Successfully deleted webhook"),
        ...describeErrorResponse(500, "Failed to delete webhook"),
    },
});

const deleteWebhookParamSchema = z.object({
    webhookId: z.string().openapi({
        description: "The ID of the webhook to delete",
    }),
});

const deleteWebhookParamSchemaWithTeamId = deleteWebhookParamSchema.extend({
    teamId: z.string(),
});

type DeleteWebhookContext = Context<AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext, string, { in: { param: z.input<typeof deleteWebhookParamSchemaWithTeamId> }, out: { param: z.infer<typeof deleteWebhookParamSchemaWithTeamId> } }>;

const _deleteWebhookMinimal = server.delete(
    "/webhooks/:webhookId",
    requireTeamAccess(),
    requirePermission("exchange.webhooks.delete", { company: succeedWhenNotFound(webhookCompany) }),
    deleteWebhookRouteDescription,
    zodValidator("param", deleteWebhookParamSchema),
    _deleteWebhookImplementation,
);

const _deleteWebhook = server.delete(
    "/:teamId/webhooks/:webhookId",
    requireTeamAccess(),
    requirePermission("exchange.webhooks.delete", { company: succeedWhenNotFound(webhookCompany) }),
    describeRoute({hide: true}),
    zodValidator("param", deleteWebhookParamSchemaWithTeamId),
    _deleteWebhookImplementation,
);

async function _deleteWebhookImplementation(c: DeleteWebhookContext) {
    try {
        const webhookId = c.req.valid("param").webhookId;
        await deleteWebhook(c.var.team.id, webhookId);
        await audit(c, {
            action: "delete",
            subsystem: "peppol.webhooks",
            objectType: "peppol.webhook",
            objectId: webhookId,
        });
        return c.json(actionSuccess());
    } catch (error) {
        return c.json(actionFailure("Could not delete webhook"), 500);
    }
}

export type DeleteWebhook = typeof _deleteWebhook | typeof _deleteWebhookMinimal;

export default server;
