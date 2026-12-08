import { getCompanyById } from "@peppol/data/companies";
import { getCompanyVerificationLog } from "@peppol/data/company-verification";
import { startVerificationPayment } from "@peppol/data/verification-payment";
import { Server, type Context } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { z } from "zod";
import "zod-openapi/extend";
import { zodValidator } from "@recommand/lib/zod-validator";
import { UserFacingError } from "@peppol/utils/util";
import { describeRoute } from "hono-openapi";
import { describeErrorResponse, describeSuccessResponse } from "@core/lib/api-docs";

const server = new Server();

const startVerificationPaymentParamSchema = z.object({
    companyVerificationLogId: z.string(),
});

type StartVerificationPaymentContext = Context<Record<string, never>, string, { in: { param: z.input<typeof startVerificationPaymentParamSchema> }, out: { param: z.infer<typeof startVerificationPaymentParamSchema> } }>;

const _startVerificationPayment = server.post(
    "/companies/verification/:companyVerificationLogId/start-payment",
    describeRoute({
        hide: true,
        security: [],
        operationId: "startCompanyVerificationPayment",
        summary: "Start Company Verification Payment",
        description: "Starts the verification payment of a session, or resumes the open one, and returns the page where the representative pays it from the company's bank account. Refused when the company's verification asks for no payment, the session is no longer open, or a payment was already made or is still being processed.",
        tags: ["Companies"],
        responses: {
            ...describeSuccessResponse("The page where the payment is made", z.object({
                checkoutUrl: z.string().openapi({ description: "The URL of the payment page." }),
            }).openapi({ ref: "CompanyVerificationPaymentCheckout" })),
            ...describeErrorResponse(400, "The payment cannot be started"),
            ...describeErrorResponse(404, "The verification session or its company was not found"),
            ...describeErrorResponse(500, "Failed to start the payment"),
        },
    }),
    zodValidator("param", startVerificationPaymentParamSchema),
    _startVerificationPaymentImplementation,
);

async function _startVerificationPaymentImplementation(c: StartVerificationPaymentContext) {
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

        const checkoutUrl = await startVerificationPayment(verificationLog, company);
        return c.json(actionSuccess({ checkoutUrl }));
    } catch (error) {
        console.error(error);
        if (error instanceof UserFacingError) {
            return c.json(actionFailure(error), 400);
        }
        return c.json(actionFailure("Could not start the payment"), 500);
    }
}

export type StartVerificationPayment = typeof _startVerificationPayment;

export default server;
