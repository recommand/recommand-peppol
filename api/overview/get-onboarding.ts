import { Server } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { z } from "zod";
import "zod-openapi/extend";
import { getOverviewOnboarding } from "@peppol/data/overview-onboarding";
import { getTeamExtension } from "@peppol/data/teams";
import { countActiveApiKeys } from "@core/data/api-keys";
import { getWebhookHealth } from "@core/data/rules/webhook-health";
import { getFailedRuleDeliveries } from "@peppol/data/overview-attention";
import { hasRequestPermission } from "@core/lib/permissions/permission-middleware";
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
      "What the overview needs to know about a team in one call: whether it has a document, whether the signed-in user sent one from a playground, where its companies' verifications stand, the team's settings, the caller's API keys and whether its webhooks reach their endpoints.",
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
      const teamId = c.var.team.id;
      // The API keys and webhooks are each left out, as null, for a caller that may not read them.
      const canReadRules = await hasRequestPermission(c, "core.rules.read");
      const [onboarding, extension, apiKeys, webhookHealth, failedRuleDeliveries] = await Promise.all([
        getOverviewOnboarding(teamId, userId),
        getTeamExtension(teamId),
        (async () =>
          c.var.user && (await hasRequestPermission(c, "core.api_keys.read"))
            ? countActiveApiKeys(c.var.user.id, teamId)
            : null)(),
        canReadRules ? getWebhookHealth(teamId) : null,
        canReadRules ? getFailedRuleDeliveries(teamId) : null,
      ]);
      return c.json(
        actionSuccess({
          onboarding: {
            ...onboarding,
            // A team without an extension row has the column defaults.
            team: {
              isPlayground: extension?.isPlayground ?? false,
              useTestNetwork: extension?.useTestNetwork ?? false,
              verificationRequirements: extension?.verificationRequirements ?? "lax",
            },
            apiKeys,
            webhookHealth: webhookHealth && {
              webhooks: webhookHealth.webhooks,
              failing: webhookHealth.failing.map((webhook) => ({
                ...webhook,
                failingSince: webhook.failingSince.toISOString(),
              })),
            },
            failedRuleDeliveries: failedRuleDeliveries && {
              ...failedRuleDeliveries,
              since: failedRuleDeliveries.since.toISOString(),
            },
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
