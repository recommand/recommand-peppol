import { getCompanyById } from "@peppol/data/companies";
import { getPublicBranding } from "@peppol/data/branding";
import { getCompanyVerificationLog, getVerificationFollowUp } from "@peppol/data/company-verification";
import { Server, type Context } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { describeRoute } from "hono-openapi";
import { UserFacingError } from "@peppol/utils/util";
import { getArratechVerificationProgress } from "@peppol/data/at/kyc-onboarding-state";
import { getCompanyIdentifiers } from "@peppol/data/company-identifiers";

const server = new Server();

const getVerificationStatusParamSchema = z.object({
    companyVerificationLogId: z.string(),
});

type GetVerificationStatusContext = Context<Record<string, never>, string, { in: { param: z.input<typeof getVerificationStatusParamSchema> }, out: { param: z.infer<typeof getVerificationStatusParamSchema> } }>;

const _getVerificationStatus = server.get(
    "/companies/verification/:companyVerificationLogId/status",
    describeRoute({ hide: true, security: [] }),
    zodValidator("param", getVerificationStatusParamSchema),
    _getVerificationStatusImplementation,
);

async function _getVerificationStatusImplementation(c: GetVerificationStatusContext) {
    try {
        const { companyVerificationLogId } = c.req.valid("param");

        const verificationLog = await getCompanyVerificationLog(companyVerificationLogId);
        if (!verificationLog) {
            return c.json(actionFailure("Company verification log not found"), 404);
        }

        const company = await getCompanyById(verificationLog.companyId);
        if (!company) {
            return c.json(actionFailure("Company not found"), 404);
        }

        // A withdrawn session is stored as rejected so that its link can no longer be
        // used, but nobody was refused: support withdrew it because an earlier session
        // already held the identity check. The page says so instead of showing a refusal.
        const withdrawn = verificationLog.withdrawal !== null;
        const followUp = await getVerificationFollowUp(verificationLog, company);
        return c.json(actionSuccess({
            status: verificationLog.status,
            withdrawn,
            errorMessage: verificationLog.arratechOnboarding || withdrawn ? null : verificationLog.errorMessage,
            companyName: company.name,
            companyId: company.id,
            // The addresses a verified company is active under.
            peppolIdentifiers: verificationLog.status === "verified"
                ? (await getCompanyIdentifiers(company.id)).map(({ scheme, identifier }) => ({ scheme, identifier }))
                : [],
            // Whether the representative signed a mandate in this session.
            mandateSigned: verificationLog.mandateAcceptedAt !== null,
            // The team's own name, logo and colours, or null to show the page unbranded.
            branding: await getPublicBranding(company.teamId),
            // Where an old link leads on to, so the page shows the company's
            // verification as it stands instead of stopping at the old outcome.
            followUp,
            // Where the team asked to send the representative once this session is
            // done. Only for a session that still stands on its own: an old link that
            // leads on to another session, or a withdrawn one, does not return them.
            returnUrl: !withdrawn && (followUp === null || followUp === "retry") ? verificationLog.returnUrl : null,
            ...getArratechVerificationProgress(verificationLog.arratechOnboarding, verificationLog.status),
        }));
    } catch (error) {
        console.error(error);
        if (error instanceof UserFacingError) {
            return c.json(actionFailure(error), 400);
        }
        return c.json(actionFailure("Could not fetch verification status"), 500);
    }
}

export type GetVerificationStatus = typeof _getVerificationStatus;

export default server;
