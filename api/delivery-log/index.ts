import { Server } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { z } from "zod";
import "zod-openapi/extend";
import { ruleActionTypeSchema, ruleDeliveryOutcomeSchema, ruleDeliveryStatusSchema } from "@core/api/rules/shared";
import { decodeDeliveryCursor, encodeDeliveryCursor } from "@core/data/rules/team-deliveries";
import { documentDirectionSchema } from "@peppol/api/documents/shared";
import { booleanQuerySchema, describeErrorResponse, describeSuccessResponse } from "@core/lib/api-docs";
import { hasRequestPermission, insufficientPermission } from "@core/lib/permissions/permission-middleware";
import { checkPeppolEntitlementForTeamId, PEPPOL_ENTITLEMENTS } from "@peppol/lib/entitlements";
import { countDeliveryLog, listDeliveryLog } from "@peppol/data/delivery-log";
import { requireIntegrationSupportedTeamAccess } from "@peppol/utils/auth-middleware";

const server = new Server();

export const deliveryLogQuerySchema = z.object({
  type: ruleActionTypeSchema.optional().openapi({
    description: "Only webhooks or only rule emails.",
  }),
  ruleId: z.string().optional().openapi({ description: "Only the deliveries of this automation rule." }),
  documentId: z.string().optional().openapi({
    description: "Only the deliveries of events about this document.",
  }),
  outcome: ruleDeliveryOutcomeSchema.optional(),
  since: z.string().datetime().optional().openapi({
    description: "Only deliveries created at or after this time.",
  }),
  test: booleanQuerySchema.optional().openapi({
    description: "Only test deliveries (`true`) or only deliveries of real events (`false`).",
  }),
  cursor: z.string().optional().openapi({
    description: "Where the page starts: the `nextCursor` of the page before. Leave out for the first page.",
  }),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const documentSchema = z
  .object({
    id: z.string(),
    direction: documentDirectionSchema,
    type: z.string(),
    number: z.string().nullable(),
    counterparty: z.string().nullable(),
  })
  .openapi({ ref: "DeliveryLogDocument", description: "The document a delivery is about, as a list names it." });

const entrySchema = z.object({
  type: ruleActionTypeSchema,
  id: z.string(),
  outcome: ruleDeliveryOutcomeSchema,
  status: ruleDeliveryStatusSchema,
  target: z.string().nullable(),
  documentId: z.string().nullable(),
  document: documentSchema.nullable(),
  error: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  ruleId: z.string(),
  ruleName: z.string(),
  actionIndex: z.number().int(),
  eventType: z.string(),
  aggregateType: z.string().nullable(),
  aggregateId: z.string().nullable(),
  httpStatus: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
  attempts: z.number().int(),
  maxAttempts: z.number().int(),
  retryAt: z.string().datetime(),
  isTest: z.boolean(),
}).openapi({ ref: "DeliveryLogEntry", description: "A delivery of an automation rule: a webhook or an email." });

const _getDeliveryLog = server.get(
  "/:teamId/delivery-log",
  requireIntegrationSupportedTeamAccess(),
  describeRoute({
    hide: true,
    operationId: "getDeliveryLog",
    summary: "Get Delivery Log",
    description:
      "The webhooks and emails the team's automation rules sent, newest first, each with the document it is about when the caller may read documents.",
    tags: ["Rules"],
    responses: {
      ...describeSuccessResponse(
        "Successfully retrieved the delivery log",
        z.object({
          entries: z.array(entrySchema),
          nextCursor: z.string().nullable(),
          total: z.number().int().nullable().openapi({
            description: "How many deliveries match the filters in all; only on the first page, null on the pages after it.",
          }),
        })
      ),
      ...describeErrorResponse(400, "Invalid cursor"),
      ...describeErrorResponse(403, "The caller may not read the team's rules"),
      ...describeErrorResponse(500, "Failed to fetch the delivery log"),
    },
  }),
  zodValidator("param", z.object({ teamId: z.string() })),
  zodValidator("query", deliveryLogQuerySchema),
  async (c) => {
    const { cursor, limit, since, ...rest } = c.req.valid("query");
    const filter = { ...rest, since: since ? new Date(since) : undefined };
    const before = cursor ? decodeDeliveryCursor(cursor) : null;
    if (cursor && !before) {
      return c.json(actionFailure("Invalid cursor"), 400);
    }

    try {
      const teamId = c.var.team.id;
      const [canReadRules, canReadDocuments, documentAccess] = await Promise.all([
        hasRequestPermission(c, "core.rules.read"),
        hasRequestPermission(c, "exchange.documents.read"),
        checkPeppolEntitlementForTeamId(teamId, PEPPOL_ENTITLEMENTS.DOCUMENT_ACCESS),
      ]);
      if (!canReadRules) {
        return c.json(insufficientPermission("core.rules.read"), 403);
      }

      const [{ entries, nextCursor }, total] = await Promise.all([
        listDeliveryLog(teamId, filter, {
          before,
          limit,
          withDocuments: canReadDocuments && documentAccess.allowed,
        }),
        // Counted once, with the first page; the pages after it keep that total.
        before ? null : countDeliveryLog(teamId, filter),
      ]);
      return c.json(
        actionSuccess({
          entries: entries.map(({ cursor: _cursor, ...entry }) => entry),
          nextCursor: nextCursor ? encodeDeliveryCursor(nextCursor) : null,
          total,
        })
      );
    } catch (error) {
      console.error(error);
      return c.json(actionFailure("Failed to fetch the delivery log"), 500);
    }
  }
);

export type DeliveryLog = typeof _getDeliveryLog;

export default server;
