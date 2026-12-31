import { Server, type Context } from "@recommand/lib/api";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { type AuthenticatedTeamContext, type AuthenticatedUserContext } from "@core/lib/auth-middleware";
import { describeRoute } from "hono-openapi";
import {
    getInbox,
} from "@peppol/data/transmitted-documents";
import {
  describeErrorResponse,
  describeSuccessResponse,
  outsideResourceScope,
} from "@core/lib/api-docs";
import { type CompanyAccessContext, requireDocumentAccess, requireIntegrationSupportedTeamAccess, requirePermission, narrowToReachableCompanies } from "@peppol/utils/auth-middleware";
import { transmittedDocumentResponse } from "./shared";
import { withDocumentDeliveries } from "@peppol/data/deliveries";

const server = new Server();

/** An incoming document. It is never a filed report, so it carries no parsed body or reporting status. */
const inboxDocumentResponse = transmittedDocumentResponse
    .omit({ parsed: true, reporting: true, xml: true })
    .openapi({ ref: "InboxDocument" });

const getInboxRouteDescription = describeRoute({
    operationId: "getInbox",
    description: "List the incoming documents that have not been marked as read. Use it as a work queue: process a document, then mark it as read so the next call no longer returns it. This response is not paginated and carries every unread incoming document, so keeping up with the marking is what keeps it a reasonable size. It differs from `GET /documents?isUnread=true&direction=incoming` in two ways: that endpoint is paginated and filterable, and it returns the parsed document body, which the inbox leaves out to stay cheap. Fetch a document by its ID when you need its contents.",
    summary: "Inbox",
    tags: ["Documents"],
    responses: {
        ...describeSuccessResponse("Successfully retrieved inbox documents", z.object({
            // Incoming documents are never filed reports, so the inbox carries no
            // reporting status either.
            documents: z.array(inboxDocumentResponse).openapi({ description: "The incoming documents that have not been marked as read." }),
        })),
        ...describeErrorResponse(500, "Failed to fetch inbox documents"),
    },
});

const getInboxQuerySchema = z.object({
    companyId: z.string().optional().openapi({
        description: "Optionally filter documents by company ID",
    }),
});

type GetInboxContext = Context<AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext, string, { in: { query: z.input<typeof getInboxQuerySchema> }, out: { query: z.infer<typeof getInboxQuerySchema> } }>;

const _getInboxMinimal = server.get(
    "/inbox",
    requireIntegrationSupportedTeamAccess({ documentTeamHeader: true }),
    requireDocumentAccess(),
    requirePermission("exchange.documents.read", { company: "filtered" }),
    getInboxRouteDescription,
    zodValidator("query", getInboxQuerySchema),
    _getInboxImplementation,
);

const _getInbox = server.get(
    "/:teamId/inbox",
    requireIntegrationSupportedTeamAccess(),
    requireDocumentAccess(),
    requirePermission("exchange.documents.read", { company: "filtered" }),
    describeRoute({hide: true}),
    zodValidator("query", getInboxQuerySchema),
    zodValidator("param", z.object({
        teamId: z.string().openapi({
            description: "The ID of the team",
        })
    })),
    _getInboxImplementation,
);

async function _getInboxImplementation(c: GetInboxContext) {
    try {
        const { companyId } = c.req.valid("query");
        const companies = narrowToReachableCompanies(c, companyId ? [companyId] : undefined);
        if (!companies.allowed) {
            return c.json(outsideResourceScope("exchange.documents.read"), 403);
        }

        const documents = await withDocumentDeliveries(await getInbox(c.var.team.id, companies.companyIds));
        return c.json(actionSuccess({ documents }));
    } catch (error) {
        return c.json(actionFailure("Failed to fetch inbox documents"), 500);
    }
};

export type GetInbox = typeof _getInbox | typeof _getInboxMinimal;

export default server;