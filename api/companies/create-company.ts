import { requireTeamAccess, type AuthenticatedTeamContext, type AuthenticatedUserContext } from "@core/lib/auth-middleware";
import {
    createCompany,
    deleteCompany,
} from "@peppol/data/companies";
import { createCompanyVerificationLog, getBaseUrlOrThrow } from "@peppol/data/company-verification";
import { acceptReturnUrl } from "@peppol/data/return-url";
import { Server, type Context } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { describeErrorResponse, describeSuccessResponse, describeValidationErrorResponse } from "@core/lib/api-docs";
import { companyCountrySchema, companyResponse, toCompanyResponse } from "@peppol/api/companies/shared";
import type { CompanyAccessContext } from "@peppol/utils/auth-middleware";
import { cleanEnterpriseNumber, cleanVatNumber, UserFacingError } from "@peppol/utils/util";
import { zodValidIsoIcdSchemeIdentifiers } from "@peppol/utils/iso-icd-scheme-identifiers";
import { audit } from "@core/lib/audit";
import { requirePermission } from "@peppol/utils/auth-middleware";

const server = new Server();

const createCompanyRouteDescription = describeRoute({
    operationId: "createCompany",
    description: "Create a business profile for sending or receiving Peppol documents. Unless `skipDefaultCompanySetup` is set, the company is given the default Peppol identifiers and document types for its country. The response includes a `verificationUrl`: verification is required before exchanging documents. After verification, Recommand registers the company for receiving if `isSmpRecipient` is true (the default); false enables sending only. A company can be created while registered with another provider. When onboarding a company whose identifiers are registered elsewhere, we recommend submitting migration keys before completing verification to avoid registration conflicts, or having the previous provider deregister those identifiers first. Identifiers can also be migrated after verification. A company not yet registered on Peppol needs no migration keys.",
    summary: "Create Company",
    tags: ["Companies"],
    responses: {
        ...describeSuccessResponse("Successfully created company", z.object({
            company: companyResponse,
            verificationUrl: z.string().openapi({
                description: "A one-time URL where an authorised representative completes the company's identity check. If its identifiers are registered elsewhere, we recommend preparing their migration or deregistration before completing verification to avoid registration conflicts. Identifiers can also be migrated after verification. Call the verify company endpoint if you need a fresh URL.",
            }),
        }).openapi({ description: "The company, as created, and the URL to verify it at." })),
        ...describeValidationErrorResponse("Invalid request data"),
        ...describeErrorResponse(401, "Unauthorized"),
        ...describeErrorResponse(500, "Failed to create company"),
    },
});

const createCompanyJsonBodySchema = z.object({
    name: z.string(),
    address: z.string(),
    postalCode: z.string(),
    city: z.string(),
    country: companyCountrySchema.openapi({
        description: "The country the company is registered in, in ISO 3166-1 alpha-2 format. Only countries Recommand supports are accepted; any other country is rejected with a 400.",
    }),
    enterpriseNumberScheme: zodValidIsoIcdSchemeIdentifiers.nullish(),
    enterpriseNumber: z.string().nullish().transform(cleanEnterpriseNumber).openapi({ description: "The enterprise number of the company. Can only contain alphanumeric characters. For Belgian businesses it will be inferred from the VAT number if not provided." }),
    vatNumber: z.string().nullish().transform(cleanVatNumber),
    email: z.string().email().or(z.literal("")).nullish().transform((val) => val?.trim() === "" ? null : val),
    phone: z.string().nullish().transform((val) => val?.trim() === "" ? null : val),
    isSmpRecipient: z.boolean().default(true),
    skipDefaultCompanySetup: z.boolean().default(false).openapi({ description: "If true, the automatic creation of company identifiers and document types will be skipped. You will need to create them afterwards using the company identifier creation endpoint and company document type creation endpoint." }),
    returnUrl: z.string().optional().openapi({
        description: "Where to send the company representative once the verification is done: an absolute `https` URL in your own app, without a username or password, up to 2048 characters (`http://localhost` is also accepted for playground teams). When the verification is verified, rejected or ends in an error, the representative is sent there, with `verification_id` and `status` added as query parameters; while it is under review, the status page offers a link back. The page shows the URL's host, so the representative sees where they go. The parameters are a convenience: rely on the `company.verification` webhook for the result. Without a return URL, the representative stays on Recommand's status page.",
        example: "https://app.example.com/onboarding/company-verified",
    }),
});

const createCompanyParamSchemaWithTeamId = z.object({
    teamId: z.string(),
});

type CreateCompanyContext = Context<AuthenticatedUserContext & AuthenticatedTeamContext & CompanyAccessContext, string, { in: { param: z.input<typeof createCompanyParamSchemaWithTeamId>, json: z.input<typeof createCompanyJsonBodySchema> }, out: { param: z.infer<typeof createCompanyParamSchemaWithTeamId>, json: z.infer<typeof createCompanyJsonBodySchema> } }>;

const _createCompanyMinimal = server.post(
    "/companies",
    requireTeamAccess({ documentTeamHeader: true }),
    requirePermission("exchange.companies.write"),
    createCompanyRouteDescription,
    zodValidator("json", createCompanyJsonBodySchema),
    _createCompanyImplementation,
);

const _createCompany = server.post(
    "/:teamId/companies",
    requireTeamAccess(),
    requirePermission("exchange.companies.write"),
    describeRoute({ hide: true }),
    zodValidator("param", createCompanyParamSchemaWithTeamId),
    zodValidator("json", createCompanyJsonBodySchema),
    _createCompanyImplementation,
);

async function _createCompanyImplementation(c: CreateCompanyContext) {
    let enterpriseNumber = c.req.valid("json").enterpriseNumber;
    let enterpriseNumberScheme = c.req.valid("json").enterpriseNumberScheme;
    if (!enterpriseNumber && c.req.valid("json").vatNumber && c.req.valid("json").country === "BE") {
        // If the country is Belgium and the vat number is provided, we can use the vat number to autogenerate the enterprise number
        enterpriseNumber = cleanEnterpriseNumber(c.req.valid("json").vatNumber!);
        if(!enterpriseNumberScheme){
            enterpriseNumberScheme = "0208";
        }
        if (enterpriseNumber?.startsWith("BE")) {
            enterpriseNumber = enterpriseNumber.slice(2);
        }
    }

    try {
        getBaseUrlOrThrow();

        // Checked before the company is created, so an invalid URL creates nothing.
        const { returnUrl: requestedReturnUrl, ...companyInput } = c.req.valid("json");
        const returnUrl = await acceptReturnUrl(c.var.team.id, requestedReturnUrl);

        const company = await createCompany({
            ...companyInput,
            teamId: c.var.team.id,
            enterpriseNumber,
            enterpriseNumberScheme,
        });

        try {
            const { log, verificationUrl } = await createCompanyVerificationLog({
                teamId: c.var.team.id,
                companyId: company.id,
                returnUrl,
            });
            await audit(c, {
                action: "create",
                subsystem: "peppol.companies",
                objectType: "peppol.company",
                objectId: company.id,
                after: {
                    name: company.name,
                    country: company.country,
                    enterpriseNumberScheme: company.enterpriseNumberScheme,
                    enterpriseNumber: company.enterpriseNumber,
                    vatNumber: company.vatNumber,
                    isSmpRecipient: company.isSmpRecipient,
                },
                metadata: { verificationLogId: log.id },
            });

            return c.json(actionSuccess({ company: toCompanyResponse(company), verificationUrl, verificationLogId: log.id }));
        } catch (error) {
            try {
                await deleteCompany({
                    teamId: c.var.team.id,
                    companyId: company.id,
                });
            } catch (rollbackError) {
                console.error(`Failed to rollback company ${company.id} after verification setup failed:`, rollbackError);
            }

            throw error;
        }
    } catch (error) {
        console.error(error);
        if (error instanceof UserFacingError) {
            if (error.field) {
                return c.json(actionFailure({ [error.field]: [error.message] }), 400);
            }
            return c.json(actionFailure(error), 400);
        }
        return c.json(actionFailure("Could not create company"), 500);
    }
}

export type CreateCompany = typeof _createCompany | typeof _createCompanyMinimal;

export default server;
