import type { AuthenticatedTeamContext, AuthenticatedUserContext } from "@core/lib/auth-middleware";
import { createCompanyVerificationLog } from "@peppol/data/company-verification";
import { acceptReturnUrl } from "@peppol/data/return-url";
import { Server, type Context } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { describeErrorResponse, describeSuccessResponse } from "@core/lib/api-docs";
import type { CompanyAccessContext } from "@peppol/utils/auth-middleware";
import { UserFacingError } from "@peppol/utils/util";
import { requirePermission, requireTeamAccess } from "@peppol/utils/auth-middleware";

const server = new Server();

const verifyCompanyRouteDescription = describeRoute({
    operationId: "verifyCompany",
    description: "To send or receive documents on behalf of a company, you must first verify your identity to confirm you are authorized to act for that company. This endpoint initiates a verification session and returns a URL. The URL leads to a secure form where an official company representative can provide proof of identity.",
    summary: "Verify Company",
    tags: ["Companies"],
    responses: {
        ...describeSuccessResponse("Successfully created verification session", z.object({ verificationUrl: z.string().openapi({ description: "The URL of the secure form where an official representative of the company provides proof of identity." }) })),
        ...describeErrorResponse(400, "Invalid request data"),
        ...describeErrorResponse(401, "Unauthorized"),
        ...describeErrorResponse(404, "Company not found"),
        ...describeErrorResponse(500, "Failed to create verification session"),
    },
});

const verifyCompanyParamSchema = z.object({
    companyId: z.string().openapi({
        description: "The ID of the company to verify",
    }),
});

const verifyCompanyParamSchemaWithTeamId = verifyCompanyParamSchema.extend({
    teamId: z.string(),
});

// The body is optional: a request without one starts or continues a session as before.
const verifyCompanyJsonBodySchema = z.object({
    returnUrl: z.string().optional().openapi({
        description: "Where to send the company representative once the verification is done: an absolute `https` URL in your own app, without a username or password, up to 2048 characters (`http://localhost` is also accepted for playground teams). When the verification is verified, rejected or ends in an error, the representative is sent there, with `verification_id` and `status` added as query parameters; while it is under review, the status page offers a link back. The page shows the URL's host, so the representative sees where they go. The parameters are a convenience: rely on the `company.verification` webhook for the result. Without a return URL, the representative stays on Recommand's status page. If the company already has an open verification session, that session's URL is returned and its return URL is replaced.",
        example: "https://app.example.com/onboarding/company-verified",
    }),
});

type VerifyCompanyContext = Context<AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext, string, { in: { param: z.input<typeof verifyCompanyParamSchemaWithTeamId>, json: z.input<typeof verifyCompanyJsonBodySchema> }, out: { param: z.infer<typeof verifyCompanyParamSchemaWithTeamId>, json: z.infer<typeof verifyCompanyJsonBodySchema> } }>;

const _verifyCompanyMinimal = server.post(
    "/companies/:companyId/verify",
    requireTeamAccess(),
    requirePermission("exchange.companies.write"),
    verifyCompanyRouteDescription,
    zodValidator("param", verifyCompanyParamSchema),
    zodValidator("json", verifyCompanyJsonBodySchema),
    _verifyCompanyImplementation,
);

const _verifyCompany = server.post(
    "/:teamId/companies/:companyId/verify",
    requireTeamAccess(),
    requirePermission("exchange.companies.write"),
    describeRoute({ hide: true }),
    zodValidator("param", verifyCompanyParamSchemaWithTeamId),
    zodValidator("json", verifyCompanyJsonBodySchema),
    _verifyCompanyImplementation,
);

async function _verifyCompanyImplementation(c: VerifyCompanyContext) {
    try {
        const companyId = c.req.valid("param").companyId;
        const returnUrl = await acceptReturnUrl(c.var.team.id, c.req.valid("json").returnUrl);

        const { log, verificationUrl } = await createCompanyVerificationLog({
            teamId: c.var.team.id,
            companyId,
            returnUrl,
        });

        return c.json(actionSuccess({ verificationUrl, verificationLogId: log.id }));
    } catch (error) {
        console.error(error);
        if (error instanceof UserFacingError) {
            if (error.field) {
                return c.json(actionFailure({ [error.field]: [error.message] }), 400);
            }
            return c.json(actionFailure(error), 400);
        }
        return c.json(actionFailure("Could not create verification session"), 500);
    }
}

export type VerifyCompany = typeof _verifyCompany | typeof _verifyCompanyMinimal;

export default server;

