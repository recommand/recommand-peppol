import { Server } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { z } from "zod";
import "zod-openapi/extend";
import { getOverviewAttention } from "@peppol/data/overview-attention";
import { getOverviewAttentionQuerySchema, overviewAttentionResponse } from "./shared";
import { describeErrorResponse, describeSuccessResponse } from "@core/lib/api-docs";
import {
  requireDocumentAccess,
  requireIntegrationSupportedTeamAccess,
  requirePermission,
} from "@peppol/utils/auth-middleware";

const server = new Server();

const _getOverviewAttention = server.get(
  "/:teamId/overview/attention",
  requireIntegrationSupportedTeamAccess(),
  requireDocumentAccess(),
  requirePermission("exchange.documents.read"),
  describeRoute({
    hide: true,
    operationId: "getOverviewAttention",
    summary: "Get Overview Attention",
    description:
      "The documents a team sent in the last 30 days that need a look: those with a failed delivery, and those still awaiting confirmation after the time a delivery usually takes. Each comes as a count with the newest few.",
    tags: ["Documents"],
    responses: {
      ...describeSuccessResponse(
        "Successfully retrieved the documents that need attention",
        z.object({ attention: overviewAttentionResponse })
      ),
      ...describeErrorResponse(401, "Unauthorized"),
      ...describeErrorResponse(403, "This team cannot access its documents"),
      ...describeErrorResponse(500, "Failed to fetch the documents that need attention"),
    },
  }),
  zodValidator("param", z.object({ teamId: z.string() })),
  zodValidator("query", getOverviewAttentionQuerySchema),
  async (c) => {
    try {
      const { companyId } = c.req.valid("query");
      const companyIds = companyId === undefined ? [] : Array.isArray(companyId) ? companyId : [companyId];
      const attention = await getOverviewAttention(c.var.team.id, companyIds);
      return c.json(actionSuccess({ attention }));
    } catch (error) {
      console.error(error);
      return c.json(actionFailure("Failed to fetch the documents that need attention"), 500);
    }
  }
);

export type GetOverviewAttention = typeof _getOverviewAttention;

export default server;
