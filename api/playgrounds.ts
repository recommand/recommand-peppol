import { requireAuth, requireTeamAccess, type AuthenticatedTeamContext, type AuthenticatedUserContext } from "@core/lib/auth-middleware";
import { getPlayground, createPlayground } from "@peppol/data/playground/playgrounds";
import { Server, type Context } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { describeRoute } from "hono-openapi";
import { anyCredentialSecurity } from "@peppol/utils/openapi";
import { zodValidator } from "@recommand/lib/zod-validator";
import { z } from "zod";
import "zod-openapi/extend";
import { describeErrorResponse, describeSuccessResponse } from "@core/lib/api-docs";
import type { CompanyAccessContext } from "@peppol/utils/auth-middleware";

const server = new Server();

const playgroundResponse = z
  .object({
    id: z.string().openapi({ description: "Team ID" }),
    name: z.string().openapi({ description: "Team name" }),
    teamDescription: z.string().openapi({ description: "Team description" }),
    isPlayground: z.boolean().openapi({ description: "Whether the team is a playground" }),
    useTestNetwork: z
      .boolean()
      .openapi({ description: "Whether to use the Peppol Test Network" }),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .openapi({ ref: "Playground" });

const getPlaygroundRouteDescription = describeRoute({
  operationId: "getPlayground",
  description: "Get the playground settings of the current team, including whether it sends over the Peppol test network. Returns a 404 for a team that is not a playground, which is how you tell the two apart.",
  summary: "Get Playground",
  security: anyCredentialSecurity,
  tags: ["Playgrounds"],
  responses: {
    ...describeSuccessResponse("Successfully retrieved playground", z.object({
      playground: playgroundResponse.openapi({ description: "The team's playground settings." }),
    })),
    ...describeErrorResponse(401, "Unauthorized"),
    ...describeErrorResponse(404, "Playground not found for this team"),
    ...describeErrorResponse(500, "Failed to fetch playground"),
  },
});

type GetPlaygroundContext = Context<AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext, string>;

const _getPlaygroundMinimal = server.get(
  "/playgrounds/current",
  requireTeamAccess({ documentTeamHeader: true }),
  getPlaygroundRouteDescription,
 _getPlaygroundImplementation,
);

const _getPlayground = server.get(
  "/:teamId/playground",
  requireTeamAccess(),
  describeRoute({hide: true}),
  zodValidator("param", z.object({ teamId: z.string() })),
 _getPlaygroundImplementation,
);

async function _getPlaygroundImplementation(c: GetPlaygroundContext) {
  try {
    const playground = await getPlayground(c.var.team.id);
    if (!playground) {
      return c.json(actionFailure("Playground not found for this team"), 404);
    }
    return c.json(actionSuccess({ playground }));
  } catch (error) {
    return c.json(actionFailure("Could not fetch playground"), 500);
  }
}

const createPlaygroundRouteDescription = describeRoute({
  operationId: "createPlayground",
  description: "Create a playground team to develop against and add the calling user to it. A playground behaves like a normal team, but nothing it sends leaves Recommand: transmissions are simulated, no company is registered in the SMP, and usage is free. Set `useTestNetwork` to send over the Peppol test network instead of simulating, which is what you want to exchange documents with another provider before going live. Switch to the playground team to use its API keys.",
  summary: "Create Playground",
  tags: ["Playgrounds"],
  responses: {
    ...describeSuccessResponse("Successfully created playground", z.object({
      playground: playgroundResponse.openapi({ description: "The playground team, as created." }),
    })),
    ...describeErrorResponse(400, "Invalid request data"),
    ...describeErrorResponse(401, "Unauthorized"),
    ...describeErrorResponse(403, "The request used an OAuth access token, which can't create a playground"),
    ...describeErrorResponse(500, "Failed to create playground"),
  },
});

const createPlaygroundJsonBodySchema = z.object({
  name: z.string().min(1).openapi({ description: "Playground name" }),
  useTestNetwork: z.boolean().default(false).openapi({ description: "Whether to use the Peppol Test Network" }),
}).openapi({
  description: "The playground's name, and whether it sends over the Peppol Test Network instead of simulating.",
});

type CreatePlaygroundContext = Context<AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext, string, { in: { json: z.input<typeof createPlaygroundJsonBodySchema> }, out: { json: z.infer<typeof createPlaygroundJsonBodySchema> } }>;

const _createPlayground = server.post(
  "/playgrounds",
  requireAuth(),
  createPlaygroundRouteDescription,
  zodValidator("json", createPlaygroundJsonBodySchema),
  _createPlaygroundImplementation,
);

async function _createPlaygroundImplementation(c: CreatePlaygroundContext) {
  try {
    const user = c.get("user");
    if (!user?.id) {
      return c.json(actionFailure("Unauthorized"), 401);
    }
    const { name, useTestNetwork } = c.req.valid("json");
    const playground = await createPlayground(user.id, name, "Playground", useTestNetwork);
    return c.json(actionSuccess({ playground }));
  } catch (error) {
    console.error(error);
    return c.json(actionFailure("Could not create playground"), 500);
  }
}

export type Playgrounds = typeof _getPlayground | typeof _getPlaygroundMinimal | typeof _createPlayground;

export default server;


