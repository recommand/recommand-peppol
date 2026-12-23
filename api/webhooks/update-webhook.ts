import { Server, type Context } from "@recommand/lib/api";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { describeErrorResponse, describeSuccessResponse, outsideResourceScope } from "@core/lib/api-docs";
import { type CompanyAccessContext, requirePermission, requireTeamAccess, webhookCompany, reachesCompany } from "@peppol/utils/auth-middleware";
import { webhookResponse } from "./shared";
import { type AuthenticatedUserContext, type AuthenticatedTeamContext } from "@core/lib/auth-middleware";
import { updateWebhook } from "@peppol/data/webhooks";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { audit } from "@core/lib/audit";

const server = new Server();

const updateWebhookRouteDescription = describeRoute({
    operationId: "updateWebhook",
    description: "Replace a webhook's configuration. `url` is required, so send the current value for anything you are not changing. The secret is the exception: omit it to keep the one in place, or send null to stop signing deliveries. Events already queued for delivery are sent to the new URL.",
    summary: "Update Webhook",
    tags: ["Webhooks"],
    responses: {
        ...describeSuccessResponse("Successfully updated webhook", z.object({ webhook: webhookResponse.openapi({ description: "The webhook, as updated." }) })),
        ...describeErrorResponse(400, "Invalid request data"),
        ...describeErrorResponse(404, "Webhook not found"),
        ...describeErrorResponse(500, "Failed to update webhook"),
    },
});

const updateWebhookParamSchema = z.object({
    webhookId: z.string().openapi({
        description: "The ID of the webhook to update",
    }),
});

const updateWebhookJsonBodySchema = z.object({
    url: z.string().url().openapi({
        description: "The HTTPS endpoint to deliver events to.",
        examples: ["https://example.com/hooks/recommand"],
    }),
    companyId: z.string().nullish().openapi({
        description: "Limit the webhook to one company's events. Leave it out to receive the events of every company in the team.",
        examples: ["c_01JQZ8X0M4T7RB6K9V2NDHW3PA"],
    }),
    secret: z.preprocess(
        (value) => value === "" ? undefined : value,
        z.string().min(1).nullable().optional()
    ).openapi({
        description: "New secret for the HMAC-SHA256 X-Signature header. Omit to preserve it or use null to disable signing.",
    }),
}).openapi({
    description: "The webhook's configuration, which replaces its current one. Leave `secret` out to keep the current secret, or send `null` to stop signing deliveries.",
});

const updateWebhookParamSchemaWithTeamId = updateWebhookParamSchema.extend({
    teamId: z.string(),
});

type UpdateWebhookContext = Context<AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext, string, { in: { param: z.input<typeof updateWebhookParamSchemaWithTeamId>, json: z.input<typeof updateWebhookJsonBodySchema> }, out: { param: z.infer<typeof updateWebhookParamSchemaWithTeamId>, json: z.infer<typeof updateWebhookJsonBodySchema> } }>;

const _updateWebhookMinimal = server.put(
    "/webhooks/:webhookId",
    requireTeamAccess(),
    requirePermission("exchange.webhooks.write", { company: webhookCompany }),
    updateWebhookRouteDescription,
    zodValidator("param", updateWebhookParamSchema),
    zodValidator("json", updateWebhookJsonBodySchema),
    _updateWebhookImplementation,
);

const _updateWebhook = server.put(
    "/:teamId/webhooks/:webhookId",
    requireTeamAccess(),
    requirePermission("exchange.webhooks.write", { company: webhookCompany }),
    describeRoute({hide: true}),
    zodValidator("param", updateWebhookParamSchema.extend({ teamId: z.string() })),
    zodValidator("json", updateWebhookJsonBodySchema),
    _updateWebhookImplementation,
);

async function _updateWebhookImplementation(c: UpdateWebhookContext) {
    try {
        // The webhook itself is in reach, as its route checked. The company it is moved to has to be as well,
        // and leaving the company out would make it a webhook for every company of the team
        if (!reachesCompany(c, c.req.valid("json").companyId)) {
            return c.json(outsideResourceScope("exchange.webhooks.write"), 403);
        }

        const webhook = await updateWebhook({
            ...c.req.valid("json"),
            teamId: c.var.team.id,
            id: c.req.valid("param").webhookId,
        });
        if (!webhook) {
            return c.json(actionFailure("Webhook not found"), 404);
        }
        await audit(c, {
            action: "update",
            subsystem: "peppol.webhooks",
            objectType: "peppol.webhook",
            objectId: webhook.id,
            after: {
                url: webhook.url,
                companyId: webhook.companyId,
                signingEnabled: webhook.secret !== null,
            },
        });
        return c.json(actionSuccess({ webhook }));
    } catch (error) {
        return c.json(actionFailure("Could not update webhook"), 500);
    }
}

export type UpdateWebhook = typeof _updateWebhook | typeof _updateWebhookMinimal;

export default server;
