import { Server, type Context } from "@recommand/lib/api";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import type {
  AuthenticatedTeamContext,
  AuthenticatedUserContext,
} from "@core/lib/auth-middleware";
import { describeRoute } from "hono-openapi";
import { CUSTOMER_SORTS, type CustomerSort, getCustomers } from "@peppol/data/customers";
import {
  describeErrorResponse,
  describeSuccessResponse,
  paginationQuery,
  paginationResponse,
} from "@core/lib/api-docs";
import { customerResponse } from "./shared";
import { requireIntegrationSupportedTeamAccess, requirePermission } from "@peppol/utils/auth-middleware";

const server = new Server();

const getCustomersRouteDescription = describeRoute({
  operationId: "getCustomers",
  description: "Get a list of customers with pagination",
  summary: "List Customers",
  tags: ["Customers"],
  responses: {
    ...describeSuccessResponse(
      "Successfully retrieved customers",
      z.object({
        customers: z.array(customerResponse).openapi({ description: "The customers on this page." }),
        pagination: paginationResponse,
      })
    ),
    ...describeErrorResponse(401, "Unauthorized"),
    ...describeErrorResponse(500, "Failed to fetch customers"),
  },
});

const getCustomersQuerySchema = paginationQuery({ defaultLimit: 10, maxLimit: 100 }).extend({
  search: z.string().optional().openapi({
    description: "Search term to filter customers",
    examples: ["customer name"],
  }),
});

/** The web app's own list, which can also be sorted. Not part of the documented API. */
const getConsoleCustomersQuerySchema = getCustomersQuerySchema.extend({
  sort: z.enum(CUSTOMER_SORTS).optional(),
});

const getCustomersParamSchema = z.object({
  teamId: z.string(),
});

type GetCustomersContext<Schema extends z.ZodTypeAny> = Context<
  AuthenticatedUserContext & AuthenticatedTeamContext,
  string,
  {
    in: {
      query: z.input<Schema>;
      param: z.input<typeof getCustomersParamSchema>;
    };
    out: {
      query: z.infer<Schema>;
      param: z.infer<typeof getCustomersParamSchema>;
    };
  }
>;

const _getCustomersMinimal = server.get(
  "/customers",
  requireIntegrationSupportedTeamAccess({ documentTeamHeader: true }),
  requirePermission("exchange.customers.read"),
  getCustomersRouteDescription,
  zodValidator("query", getCustomersQuerySchema),
  (c: GetCustomersContext<typeof getCustomersQuerySchema>) => _getCustomersImplementation(c, c.req.valid("query"))
);

const _getCustomers = server.get(
  "/:teamId/customers",
  requireIntegrationSupportedTeamAccess(),
  requirePermission("exchange.customers.read"),
  describeRoute({ hide: true }),
  zodValidator("query", getConsoleCustomersQuerySchema),
  zodValidator("param", getCustomersParamSchema),
  (c: GetCustomersContext<typeof getConsoleCustomersQuerySchema>) => _getCustomersImplementation(c, c.req.valid("query"))
);

async function _getCustomersImplementation(
  c: GetCustomersContext<typeof getCustomersQuerySchema>,
  query: z.infer<typeof getCustomersQuerySchema> & { sort?: CustomerSort }
) {
  try {
    const { page, limit, search, sort } = query;
    const { customers, total } = await getCustomers(c.var.team.id, {
      page,
      limit,
      search,
      sort,
    });

    return c.json(
      actionSuccess({
        customers,
        pagination: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
      })
    );
  } catch (error) {
    return c.json(actionFailure("Failed to fetch customers"), 500);
  }
}

export type ListCustomers = typeof _getCustomers | typeof _getCustomersMinimal;

export default server;
