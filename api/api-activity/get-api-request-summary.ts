import { getApiRequestSummary } from "@core/lib/api-request-summary";
import { describeErrorResponse, describeSuccessResponse } from "@core/lib/api-docs";
import { type AuthenticatedTeamContext, type AuthenticatedUserContext } from "@core/lib/auth-middleware";
import { requireIntegrationSupportedTeamAccess, requirePermission } from "@peppol/utils/auth-middleware";
import { type Context, Server } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { z } from "zod";
import "zod-openapi/extend";
import { apiRequestSummaryQuerySchema, apiRequestSummaryResponse, toApiRequestSummaryFilters } from "./shared";

const server = new Server();

type GetApiRequestSummaryContext = Context<
  AuthenticatedUserContext & AuthenticatedTeamContext,
  string,
  {
    in: { param: { teamId: string }; query: z.input<typeof apiRequestSummaryQuerySchema> };
    out: { query: z.infer<typeof apiRequestSummaryQuerySchema> };
  }
>;

// For the dashboard only, so it is left out of the API reference and has no public path
const _getApiRequestSummary = server.get(
  "/:teamId/api-activity/summary",
  requireIntegrationSupportedTeamAccess(),
  requirePermission("core.api_keys.read"),
  describeRoute({
    hide: true,
    operationId: "getTeamApiRequestSummary",
    summary: "Summarize API Requests",
    description: "How many requests the team made to the API, the share that failed and their 95th percentile duration, for the list's filters except status.",
    tags: ["API activity"],
    responses: {
      ...describeSuccessResponse("Successfully summarized API requests", z.object({ summary: apiRequestSummaryResponse })),
      ...describeErrorResponse(400, "Invalid filters"),
      ...describeErrorResponse(401, "Unauthorized"),
      ...describeErrorResponse(500, "Failed to summarize API requests"),
    },
  }),
  zodValidator("param", z.object({ teamId: z.string() })),
  zodValidator("query", apiRequestSummaryQuerySchema),
  async (c: GetApiRequestSummaryContext) => {
    try {
      const { value, computedAt, updating } = await getApiRequestSummary(c.var.team.id, toApiRequestSummaryFilters(c.req.valid("query")));
      const figures = value.timedOut
        ? { requests: null, errorRate: null, p95DurationMs: null }
        : {
            requests: value.requests,
            errorRate: value.requests > 0 ? value.errors / value.requests : null,
            p95DurationMs: value.p95DurationMs,
          };
      return c.json(
        actionSuccess({ summary: { ...figures, timedOut: value.timedOut, computedAt: computedAt.toISOString(), updating } })
      );
    } catch (error) {
      console.error(error);
      return c.json(actionFailure("Could not summarize API requests"), 500);
    }
  }
);

export type GetApiRequestSummary = typeof _getApiRequestSummary;

export default server;
