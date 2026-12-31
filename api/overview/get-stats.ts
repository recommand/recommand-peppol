import { Server } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { z } from "zod";
import "zod-openapi/extend";
import { getDocumentStats } from "@peppol/data/document-stats";
import { documentStatsResponse, getOverviewStatsQuerySchema } from "./shared";
import { describeErrorResponse, describeSuccessResponse, outsideResourceScope } from "@core/lib/api-docs";
import { requireDocumentAccess, requireIntegrationSupportedTeamAccess, requirePermission, narrowToReachableCompanies } from "@peppol/utils/auth-middleware";

const server = new Server();

const _getOverviewStats = server.get(
  "/:teamId/overview/stats",
  requireIntegrationSupportedTeamAccess(),
  requireDocumentAccess(),
  requirePermission("exchange.documents.read", { company: "filtered" }),
  describeRoute({
    hide: true,
    operationId: "getDocumentStats",
    summary: "Get Document Statistics",
    description:
      "Counts the documents a team sent and received over a period, compares them with the period of equal length right before it, and splits them per calendar day. The period defaults to the 30 days up to now and covers at most 366 days.",
    tags: ["Documents"],
    responses: {
      ...describeSuccessResponse(
        "Successfully retrieved document statistics",
        z.object({ stats: documentStatsResponse })
      ),
      ...describeErrorResponse(400, "Invalid period or time zone"),
      ...describeErrorResponse(403, "This team cannot access its documents"),
      ...describeErrorResponse(500, "Failed to fetch document statistics"),
    },
  }),
  zodValidator("param", z.object({ teamId: z.string() })),
  zodValidator("query", getOverviewStatsQuerySchema),
  async (c) => {
    try {
      const query = c.req.valid("query");
      const companies = narrowToReachableCompanies(c, query.companyIds);
      if (!companies.allowed) {
        return c.json(outsideResourceScope("exchange.documents.read"), 403);
      }

      const stats = await getDocumentStats(c.var.team.id, { ...query, companyIds: companies.companyIds });
      return c.json(
        actionSuccess({
          stats: {
            ...stats,
            period: { from: stats.period.from.toISOString(), to: stats.period.to.toISOString() },
            previousPeriod: {
              from: stats.previousPeriod.from.toISOString(),
              to: stats.previousPeriod.to.toISOString(),
            },
          },
        })
      );
    } catch (error) {
      console.error(error);
      return c.json(actionFailure("Failed to fetch document statistics"), 500);
    }
  }
);

export type GetOverviewStats = typeof _getOverviewStats;

export default server;
