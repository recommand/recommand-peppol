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
import { type CompanyAccessContext, requireIntegrationSupportedTeamAccess, requirePermission } from "@peppol/utils/auth-middleware";

const server = new Server();

const getCompaniesRouteDescription = describeRoute({
    operationId: "getCompanies",
    description: "List every company registered under the team, with its verification and SMP registration status. This response is not paginated.",
    summary: "List Companies",
    tags: ["Companies"],
    responses: {
        ...describeSuccessResponse("Successfully retrieved companies", z.object({ companies: z.array(companyResponse).openapi({ description: "Every company registered under the team." }) })),
        ...describeErrorResponse(401, "Unauthorized"),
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
    requirePermission("exchange.companies.read"),
    getCompaniesRouteDescription,
    zodValidator("query", getCompaniesQuerySchema),
    _getCompaniesImplementation,
);

const _getCompanies = server.get(
    "/:teamId/companies",
    requireIntegrationSupportedTeamAccess(),
    requirePermission("exchange.companies.read"),
    describeRoute({hide: true}),
    zodValidator("param", getCompaniesParamSchemaWithTeamId),
    zodValidator("query", getTeamCompaniesQuerySchema),
    _getCompaniesImplementation,
);

async function _getCompaniesImplementation(c: GetCompaniesContext) {
    try {
        const query: z.infer<typeof getTeamCompaniesQuerySchema> = c.req.valid("query");
        const allCompanies = await getCompanies(c.var.team.id, {
            enterpriseNumber: query.enterpriseNumber,
            vatNumber: query.vatNumber,
            search: query.search,
            limit: query.limit,
        });
        return c.json(actionSuccess({ companies: allCompanies.map(toCompanyResponse) }));
    } catch (error) {
        return c.json(actionFailure("Could not fetch companies"), 500);
    }
}

export type GetCompanies = typeof _getCompanies | typeof _getCompaniesMinimal;

export default server;
