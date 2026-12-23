import { Server, type Context } from "@recommand/lib/api";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { describeErrorResponse, describeSuccessResponse, outsideResourceScope } from "@core/lib/api-docs";
import { type CompanyAccessContext, requirePermission, narrowToReachableCompanies, reachesCompany } from "@peppol/utils/auth-middleware";
import { webhookResponse } from "./shared";
import { type AuthenticatedUserContext, type AuthenticatedTeamContext, requireTeamAccess } from "@core/lib/auth-middleware";
import { getWebhooks, getWebhooksByCompany } from "@peppol/data/webhooks";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";

const server = new Server();

const getWebhooksRouteDescription = describeRoute({
    operationId: "getWebhooks",
    description: "List the webhooks configured for the team, with their signing secrets. Use it to check what is subscribed before adding another endpoint.",
    summary: "List Webhooks",
    tags: ["Webhooks"],
    responses: {
        ...describeSuccessResponse("Successfully retrieved webhooks", z.object({ webhooks: z.array(webhookResponse).openapi({ description: "The team's webhooks." }) })),
        ...describeErrorResponse(500, "Failed to fetch webhooks"),
    },
});

const getWebhooksQuerySchema = z.object({
    companyId: z.string().optional().openapi({
        description: "Return the webhooks that deliver this company's events: the ones limited to it, plus the team-wide webhooks that receive every company's events. Leave it out to list all of the team's webhooks.",
        examples: ["c_01JQZ8X0M4T7RB6K9V2NDHW3PA"],
    }),
});

const getWebhooksParamSchemaWithTeamId = z.object({
    teamId: z.string(),
});

type GetWebhooksContext = Context<AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext, string, { in: { query: z.input<typeof getWebhooksQuerySchema>, param: z.input<typeof getWebhooksParamSchemaWithTeamId> }, out: { query: z.infer<typeof getWebhooksQuerySchema>, param: z.infer<typeof getWebhooksParamSchemaWithTeamId> } }>;

const _getWebhooksMinimal = server.get(
    "/webhooks",
    requireTeamAccess(),
    requirePermission("exchange.webhooks.read", { company: "filtered" }),
    getWebhooksRouteDescription,
    zodValidator("query", getWebhooksQuerySchema),
    _getWebhooksImplementation,
);

const _getWebhooks = server.get(
    "/:teamId/webhooks",
    requireTeamAccess(),
    requirePermission("exchange.webhooks.read", { company: "filtered" }),
    describeRoute({hide: true}),
    zodValidator("param", getWebhooksParamSchemaWithTeamId),
    zodValidator("query", getWebhooksQuerySchema),
    _getWebhooksImplementation,
);

async function _getWebhooksImplementation(c: GetWebhooksContext) {
    try {
        const { companyId } = c.req.valid("query");
        const companies = narrowToReachableCompanies(c, companyId ? [companyId] : undefined);
        if (!companies.allowed) {
            return c.json(outsideResourceScope("exchange.webhooks.read"), 403);
        }

        const allWebhooks = companyId
            ? await getWebhooksByCompany(c.var.team.id, companyId)
            : await getWebhooks(c.var.team.id);
        // A webhook for every company of the team is out of reach of a credential limited to some of them
        return c.json(actionSuccess({ webhooks: allWebhooks.filter((webhook) => reachesCompany(c, webhook.companyId)) }));
    } catch (error) {
        return c.json(actionFailure("Could not fetch webhooks"), 500);
    }
}

export type GetWebhooks = typeof _getWebhooks | typeof _getWebhooksMinimal;

export default server;