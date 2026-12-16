import {
    createCompanyIdentifier,
} from "@peppol/data/company-identifiers";
import { Server, type Context } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { describeErrorResponse, describeSuccessResponse } from "@core/lib/api-docs";
import { type CompanyAccessContext, requireCompanyAccess, requirePermission, requirePermissionWhen } from "@peppol/utils/auth-middleware";
import { companyIdentifierResponse } from "./shared";
import type { AuthenticatedUserContext, AuthenticatedTeamContext } from "@core/lib/auth-middleware";
import { UserFacingError } from "@peppol/utils/util";
import { shouldRegisterWithSmp } from "@peppol/utils/playground";
import { audit } from "@core/lib/audit";

const server = new Server();

// A migration key takes the identifier over from another access point, which is what `migrate` is for
const requiresMigratePermission = requirePermissionWhen(
    "exchange.identifiers.migrate",
    async (c) => Boolean(((await c.req.json().catch(() => null)) as { migrationKey?: unknown } | null)?.migrationKey)
);

const createIdentifierRouteDescription = describeRoute({
    operationId: "createCompanyIdentifier",
    description: "Add a Peppol identifier the company can be addressed by. When the company is registered as an SMP recipient, the identifier is registered in the SMP as well, which is what makes the address reachable on the network. A company created without `skipDefaultCompanySetup` already has the default identifiers for its country, so use this to add an extra address, for example a GLN alongside a national registration number.",
    summary: "Create Company Identifier",
    tags: ["Company Identifiers"],
    responses: {
        ...describeSuccessResponse("Successfully created company identifier", z.object({ identifier: companyIdentifierResponse.openapi({ description: "The identifier, as created." }) })),
        ...describeErrorResponse(400, "Invalid request data"),
        ...describeErrorResponse(401, "Unauthorized"),
        ...describeErrorResponse(500, "Failed to create company identifier"),
    },
});

const createIdentifierParamSchema = z.object({
    companyId: z.string().openapi({
        description: "The ID of the company to create an identifier for",
    }),
});

const createIdentifierJsonBodySchema = z.object({
    scheme: z.string().min(1, "Scheme is required").openapi({
        description: "The scheme of the identifier",
    }),
    identifier: z.string().min(1, "Identifier is required").openapi({
        description: "The value of the identifier",
    }),
    migrationKey: z.string().trim().min(8).max(24).optional().openapi({
        description: "A Peppol migration key issued by the provider that currently publishes this identifier for receiving. With it, the identifier is taken over from that provider without a gap instead of failing because it is registered elsewhere. Ask the previous provider for the key. When the company is not yet publishable, for example because its identity check is still open or it is not registered as a recipient, the key is kept and used the moment the company is registered. Needs the `exchange.identifiers.migrate` permission too.",
        examples: ["Ab12$#xyZ9!kLm"],
    }),
}).openapi({
    description: "The Peppol identifier to add, as its scheme and value, with the migration key when another provider publishes it today.",
});

const createIdentifierParamSchemaWithTeamId = createIdentifierParamSchema.extend({ teamId: z.string() });

type CreateIdentifierContext = Context<AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext, string, { in: { param: z.input<typeof createIdentifierParamSchemaWithTeamId>, json: z.input<typeof createIdentifierJsonBodySchema> }, out: { param: z.infer<typeof createIdentifierParamSchemaWithTeamId>, json: z.infer<typeof createIdentifierJsonBodySchema> } }>;

const _createIdentifierMinimal = server.post(
    "/companies/:companyId/identifiers",
    requireCompanyAccess(),
    requirePermission("exchange.identifiers.write"),
    requiresMigratePermission,
    createIdentifierRouteDescription,
    zodValidator("param", createIdentifierParamSchema),
    zodValidator("json", createIdentifierJsonBodySchema),
    _createIdentifierImplementation,
);

const _createIdentifier = server.post(
    "/:teamId/companies/:companyId/identifiers",
    requireCompanyAccess(),
    requirePermission("exchange.identifiers.write"),
    requiresMigratePermission,
    describeRoute({ hide: true }),
    zodValidator("param", createIdentifierParamSchemaWithTeamId),
    zodValidator("json", createIdentifierJsonBodySchema),
    _createIdentifierImplementation,
);

async function _createIdentifierImplementation(c: CreateIdentifierContext) {
    try {
        const skipSmpRegistration = !shouldRegisterWithSmp({ isPlayground: c.var.team.isPlayground, useTestNetwork: c.var.team.useTestNetwork, isSmpRecipient: c.var.company.isSmpRecipient, isVerified: c.var.company.isVerified, verificationRequirements: c.var.team.verificationRequirements ?? undefined, smpProvider: c.var.company.smpProvider });
        const { migrationKey, ...companyIdentifier } = c.req.valid("json");
        const identifier = await createCompanyIdentifier({
            companyIdentifier: {
                ...companyIdentifier,
                companyId: c.req.valid("param").companyId,
            },
            skipSmpRegistration,
            useTestNetwork: c.var.team.useTestNetwork ?? false,
            migrationKey,
        });
        await audit(c, {
            action: "create",
            subsystem: "peppol.identifiers",
            objectType: "peppol.identifier",
            objectId: identifier.id,
            after: {
                companyId: identifier.companyId,
                scheme: identifier.scheme,
                identifier: identifier.identifier,
            },
            metadata: { skipSmpRegistration, withMigrationKey: !!migrationKey },
        });

        return c.json(actionSuccess({ identifier }));
    } catch (error) {
        console.error(error);
        if (error instanceof UserFacingError) {
            return c.json(actionFailure(error.message), 400);
        }
        return c.json(actionFailure("Could not create company identifier"), 500);
    }
}

export type CreateIdentifier = typeof _createIdentifier | typeof _createIdentifierMinimal;

export default server;
