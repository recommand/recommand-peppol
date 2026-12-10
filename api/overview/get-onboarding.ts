import { Server } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { z } from "zod";
import "zod-openapi/extend";
import { getOverviewOnboarding } from "@peppol/data/overview-onboarding";
import { overviewOnboardingResponse } from "./shared";
import { describeErrorResponse, describeSuccessResponse } from "@core/lib/api-docs";
import {
  requireDocumentAccess,
  requireIntegrationSupportedTeamAccess,
  requirePermission,
} from "@peppol/utils/auth-middleware";

const server = new Server();

const _getOverviewOnboarding = server.get(
  "/:teamId/overview/onboarding",
  requireIntegrationSupportedTeamAccess(),
  requireDocumentAccess(),
  requirePermission("exchange.documents.read"),
  describeRoute({
    hide: true,
    operationId: "getOverviewOnboarding",
    summary: "Get Overview Onboarding",
    description:
      "What the overview's checklist needs for a team that has no documents yet: whether it has one, whether the signed-in user sent one from a playground, and where its companies' verifications stand.",
    tags: ["Documents"],
    responses: {
      ...describeSuccessResponse(
        "Successfully retrieved the onboarding state",
        z.object({ onboarding: overviewOnboardingResponse })
      ),
      ...describeErrorResponse(401, "Unauthorized"),
      ...describeErrorResponse(403, "This team cannot access its documents"),
      ...describeErrorResponse(500, "Failed to fetch the onboarding state"),
    },
  }),
  zodValidator("param", z.object({ teamId: z.string() })),
  async (c) => {
    try {
      // Only a signed-in user gets the playground fields: they describe the
      // user's other teams, which an API key or app for this team may not reach.
      const userId = c.get("authenticationMethod") === "cookie" ? (c.var.user?.id ?? null) : null;
      const onboarding = await getOverviewOnboarding(c.var.team.id, userId);
      return c.json(
        actionSuccess({
          onboarding: {
            ...onboarding,
            companies: onboarding.companies.map((company) => ({
              ...company,
              verification: company.verification && {
                status: company.verification.status,
                startedAt: company.verification.startedAt.toISOString(),
              },
            })),
          },
        })
      );
    } catch (error) {
      console.error(error);
      return c.json(actionFailure("Failed to fetch the onboarding state"), 500);
    }
  }
);

export type GetOverviewOnboarding = typeof _getOverviewOnboarding;

export default server;
