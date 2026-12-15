import { listApiRequests } from "@core/data/api-requests";
import { describeErrorResponse, describeSuccessResponse, paginationResponse } from "@core/lib/api-docs";
import { type AuthenticatedTeamContext, type AuthenticatedUserContext } from "@core/lib/auth-middleware";
import { requireIntegrationSupportedTeamAccess, requirePermission } from "@peppol/utils/auth-middleware";
import { type Context, Server } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { zodValidator } from "@recommand/lib/zod-validator";
import { type DescribeRouteOptions, describeRoute } from "hono-openapi";
import { z } from "zod";
import "zod-openapi/extend";
import { apiRequestResponse, listApiRequestsQuerySchema, retentionNote, toApiRequestFilters, toApiRequestResponse } from "./shared";

const server = new Server();

// The dashboard's route; API activity is not part of the public API
const listApiRequestsRouteOptions = {
  hide: true,
  operationId: "listTeamApiRequests",
  summary: "List API Requests",
  description: `The requests the team made to the API, newest first, with their status, duration and error. ${retentionNote}`,
  tags: ["API activity"],
  responses: {
    ...describeSuccessResponse(
      "Successfully retrieved API requests",
      z.object({
        requests: z.array(apiRequestResponse).openapi({ description: "The requests on this page." }),
        pagination: paginationResponse,
      })
    ),
    ...describeErrorResponse(400, "Invalid filters"),
    ...describeErrorResponse(401, "Unauthorized"),
    ...describeErrorResponse(500, "Failed to load API requests"),
  },
} satisfies DescribeRouteOptions;

type ListApiRequestsContext = Context<
  AuthenticatedUserContext & AuthenticatedTeamContext,
  string,
  { in: { query: z.input<typeof listApiRequestsQuerySchema> }; out: { query: z.infer<typeof listApiRequestsQuerySchema> } }
>;

const _listApiRequests = server.get(
  "/:teamId/api-activity",
  requireIntegrationSupportedTeamAccess(),
  requirePermission("core.api_keys.read"),
  describeRoute(listApiRequestsRouteOptions),
  zodValidator("param", z.object({ teamId: z.string() })),
  zodValidator("query", listApiRequestsQuerySchema),
  _listApiRequestsImplementation
);

async function _listApiRequestsImplementation(c: ListApiRequestsContext) {
  try {
    const query = c.req.valid("query");
    const { requests, pagination } = await listApiRequests(c.var.team.id, toApiRequestFilters(query), {
      page: query.page,
      limit: query.limit,
      sort: query.sort,
    });
    return c.json(actionSuccess({ requests: requests.map(toApiRequestResponse), pagination }));
  } catch (error) {
    console.error(error);
    return c.json(actionFailure("Could not load API requests"), 500);
  }
}

export type ListApiRequests = typeof _listApiRequests;

export default server;
