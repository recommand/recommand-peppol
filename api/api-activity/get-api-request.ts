import { getApiRequest } from "@core/data/api-requests";
import { describeErrorResponse, describeSuccessResponse } from "@core/lib/api-docs";
import { type AuthenticatedTeamContext, type AuthenticatedUserContext } from "@core/lib/auth-middleware";
import { holdsPermission, requireIntegrationSupportedTeamAccess, requirePermission } from "@peppol/utils/auth-middleware";
import { type Context, Server } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { zodValidator } from "@recommand/lib/zod-validator";
import { type DescribeRouteOptions, describeRoute } from "hono-openapi";
import { z } from "zod";
import "zod-openapi/extend";
import { apiRequestDetailResponse, requestIdParamSchema, retentionNote, toApiRequestDetailResponse } from "./shared";

const server = new Server();

// The dashboard's route; API activity is not part of the public API
const getApiRequestRouteOptions = {
  hide: true,
  operationId: "getTeamApiRequest",
  summary: "Get API Request",
  description: `One request the team made to the API, by the request ID returned in its \`Recommand-Request-Id\` response header, with the body of a failed request for who may read all of the team's documents. ${retentionNote}`,
  tags: ["API activity"],
  responses: {
    ...describeSuccessResponse("Successfully retrieved the API request", z.object({ request: apiRequestDetailResponse })),
    ...describeErrorResponse(401, "Unauthorized"),
    ...describeErrorResponse(404, "No such request was recorded for the team, or it is older than the retention period"),
    ...describeErrorResponse(500, "Failed to load the API request"),
  },
} satisfies DescribeRouteOptions;

type GetApiRequestContext = Context<
  AuthenticatedUserContext & AuthenticatedTeamContext,
  string,
  { in: { param: z.input<typeof requestIdParamSchema> & { teamId: string } }; out: { param: z.infer<typeof requestIdParamSchema> } }
>;

const _getApiRequest = server.get(
  "/:teamId/api-activity/:requestId",
  requireIntegrationSupportedTeamAccess(),
  requirePermission("core.api_keys.read"),
  describeRoute(getApiRequestRouteOptions),
  zodValidator("param", requestIdParamSchema.extend({ teamId: z.string() })),
  _getApiRequestImplementation
);

async function _getApiRequestImplementation(c: GetApiRequestContext) {
  try {
    const request = await getApiRequest(c.var.team.id, c.req.valid("param").requestId);
    if (!request) {
      return c.json(actionFailure("API request not found"), 404);
    }
    const detail = toApiRequestDetailResponse(request);
    // The body can hold a document of any of the team's companies
    if (!(await holdsPermission(c, "exchange.documents.read"))) {
      return c.json(actionSuccess({ request: { ...detail, requestBody: null, requestBodySize: null } }));
    }
    return c.json(actionSuccess({ request: detail }));
  } catch (error) {
    console.error(error);
    return c.json(actionFailure("Could not load the API request"), 500);
  }
}

export type GetApiRequest = typeof _getApiRequest;

export default server;
