import { type AuthenticatedTeamContext, type AuthenticatedUserContext } from "@core/lib/auth-middleware";
import {
    getCompanies,
} from "@peppol/data/companies";
import { Server, type Context } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { describeErrorResponse, describeSuccessResponse } from "@core/lib/api-docs";
import { companyFilters, companyResponse, toCompanyResponse } from "./shared";
import { type CompanyAccessContext, requireIntegrationSupportedTeamAccess, requirePermission, narrowToReachableCompanies } from "@peppol/utils/auth-middleware";
import { getTeamExtension } from "@peppol/data/teams";
import { availableDocumentProfiles } from "@peppol/utils/pipelines/sending/sending-policy";

const server = new Server();

const getCompaniesRouteDescription = describeRoute({
    operationId: "getCompanies",
    description: "List every company registered under the team, with its verification and SMP registration status. This response is not paginated.",
    summary: "List Companies",
    tags: ["Companies"],
    responses: {
        ...describeSuccessResponse("Successfully retrieved companies", z.object({ companies: z.array(companyResponse).openapi({ description: "Every company registered under the team." }) })),
        ...describeErrorResponse(500, "Failed to fetch companies"),
    },
});

const getCompaniesQuerySchema = companyFilters;

// The Console searches a team's companies and asks for the best few matches.
const getTeamCompaniesQuerySchema = companyFilters.extend({
    search: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
});

const getCompaniesParamSchemaWithTeamId = z.object({
    teamId: z.string(),
});

type GetCompaniesContext = Context<AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext, string, { in: { param: z.input<typeof getCompaniesParamSchemaWithTeamId>, query: z.input<typeof getTeamCompaniesQuerySchema> }, out: { param: z.infer<typeof getCompaniesParamSchemaWithTeamId>, query: z.infer<typeof getTeamCompaniesQuerySchema> } }>;

const _getCompaniesMinimal = server.get(
    "/companies",
    requireIntegrationSupportedTeamAccess({ documentTeamHeader: true }),
    requirePermission("exchange.companies.read", { company: "filtered" }),
    getCompaniesRouteDescription,
    zodValidator("query", getCompaniesQuerySchema),
    _getCompaniesImplementation,
);

const _getCompanies = server.get(
    "/:teamId/companies",
    requireIntegrationSupportedTeamAccess(),
    requirePermission("exchange.companies.read", { company: "filtered" }),
    describeRoute({hide: true}),
    zodValidator("param", getCompaniesParamSchemaWithTeamId),
    zodValidator("query", getTeamCompaniesQuerySchema),
    _getCompaniesImplementation,
);

async function _getCompaniesImplementation(c: GetCompaniesContext) {
    try {
        const query: z.infer<typeof getTeamCompaniesQuerySchema> = c.req.valid("query");
        // A credential limited to some companies lists those only
        const reachable = narrowToReachableCompanies(c);
        const allCompanies = await getCompanies(c.var.team.id, {
            enterpriseNumber: query.enterpriseNumber,
            vatNumber: query.vatNumber,
            search: query.search,
            limit: query.limit,
            companyIds: reachable.allowed ? reachable.companyIds : [],
        });
        if (!c.req.param("teamId")) {
            return c.json(actionSuccess({ companies: allCompanies.map(toCompanyResponse) }));
        }
        const team = await getTeamExtension(c.var.team.id);
        return c.json(actionSuccess({ companies: allCompanies.map(company => ({
            ...toCompanyResponse(company),
            availableDocumentProfiles: availableDocumentProfiles(company, team?.isPlayground ?? false),
        })) }));
    } catch (error) {
        return c.json(actionFailure("Could not fetch companies"), 500);
    }
}

export type GetCompanies = typeof _getCompanies | typeof _getCompaniesMinimal;

export default server;
