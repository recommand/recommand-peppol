import { Server } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { z } from "zod";
import "zod-openapi/extend";
import { getIntegrationHealth } from "@peppol/data/integration-health";
import { getOverviewHealthQuerySchema, integrationHealthResponse } from "./shared";
import { describeErrorResponse, describeSuccessResponse } from "@core/lib/api-docs";
import {
  requireDocumentAccess,
  requireIntegrationSupportedTeamAccess,
  requirePermission,
} from "@peppol/utils/auth-middleware";

const server = new Server();

const _getOverviewHealth = server.get(
  "/:teamId/overview/health",
  requireIntegrationSupportedTeamAccess(),
  requireDocumentAccess(),
  requirePermission("exchange.documents.read"),
  describeRoute({
    hide: true,
    operationId: "getIntegrationHealth",
    summary: "Get Integration Health",
    description:
      "How the team's sending is going: the Peppol deliveries of the documents sent in the last 24 hours, and the French e-reporting filings of today.",
    tags: ["Documents"],
    responses: {
      ...describeSuccessResponse(
        "Successfully retrieved integration health",
        z.object({ health: integrationHealthResponse })
      ),
      ...describeErrorResponse(400, "Invalid time zone"),
      ...describeErrorResponse(401, "Unauthorized"),
      ...describeErrorResponse(403, "This team cannot access its documents"),
      ...describeErrorResponse(500, "Failed to fetch integration health"),
    },
  }),
  zodValidator("param", z.object({ teamId: z.string() })),
  zodValidator("query", getOverviewHealthQuerySchema),
  async (c) => {
    try {
      const health = await getIntegrationHealth(c.var.team.id, c.req.valid("query"));
      return c.json(actionSuccess({ health }));
    } catch (error) {
      console.error(error);
      return c.json(actionFailure("Failed to fetch integration health"), 500);
    }
  }
);

export type GetOverviewHealth = typeof _getOverviewHealth;

export default server;
