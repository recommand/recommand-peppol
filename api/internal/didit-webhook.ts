import { Server } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { describeRoute } from "hono-openapi";
import { createHmac, timingSafeEqual } from "crypto";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@recommand/db";
import { companyVerificationLog } from "@peppol/db/schema";
import { UserFacingError } from "@peppol/utils/util";
import { createCompanyVerificationLog, finalizeCompanyVerification, getCompanyVerificationLog, holdVerificationForRepresentativeReview, isFinalVerificationStatus } from "@peppol/data/company-verification";
import { withVerificationLock, VerificationBusyError } from "@peppol/data/verification-lock";
import { requiresArratechKycReview } from "@peppol/data/at/kyc";
import { startArratechKycReview } from "@peppol/data/at/kyc-review";
import { getCompanyById } from "@peppol/data/companies";
import { sendManualVerificationDeclinedEmail, sendManualVerificationEmail } from "@peppol/data/send-manual-verification-email";

const server = new Server();

server.post(
  "/didit",
  describeRoute({ hide: true, security: [] }),
  async (c) => {
    console.log("Received Didit webhook");
    const webhookSecret = process.env.DIDIT_WEBHOOK_SECRET_KEY;
    if (!webhookSecret) {
      console.error("DIDIT_WEBHOOK_SECRET_KEY environment variable is not set");
      return c.json(actionFailure("Webhook secret not configured"), 500);
    }

    try {
      const rawBody = await c.req.raw.clone().text();
      const signature = c.req.header("X-Signature");
      const timestamp = c.req.header("X-Timestamp");

      if (!signature || !timestamp) {
        return c.json(actionFailure("Missing signature or timestamp"), 401);
      }

      const currentTime = Math.floor(Date.now() / 1000);
      const incomingTime = parseInt(timestamp, 10);
      if (Math.abs(currentTime - incomingTime) > 300) {
        return c.json(actionFailure("Request timestamp is stale"), 401);
      }

      const hmac = createHmac("sha256", webhookSecret);
      const expectedSignature = hmac.update(rawBody).digest("hex");

      const expectedSignatureBuffer = Buffer.from(expectedSignature, "utf8");
      const providedSignatureBuffer = Buffer.from(signature, "utf8");

      if (
        expectedSignatureBuffer.length !== providedSignatureBuffer.length ||
        !timingSafeEqual(expectedSignatureBuffer, providedSignatureBuffer)
      ) {
        return c.json(actionFailure("Invalid signature"), 401);
      }

      const diditWebhookSchema = z.object({
        session_id: z.string(),
        status: z.string(),
        vendor_data: z.string(),
        webhook_type: z.string(),
        decision: z.object({
          id_verification: z.object({
            first_name: z.string().optional().nullable(),
            last_name: z.string().optional().nullable(),
          }).optional(),
          reviews: z.array(z.object({
            new_status: z.string().nullable(),
            comment: z.string().optional().nullable(),
          })).optional(),
        }).optional(),
      });

      const parseResult = diditWebhookSchema.safeParse(JSON.parse(rawBody));
      if (!parseResult.success) {
        console.error("Invalid webhook payload:", parseResult.error);
        return c.json(actionFailure("Invalid webhook payload: " + parseResult.error.message), 400);
      }

      const { session_id, status, vendor_data, webhook_type, decision } = parseResult.data;

      if (webhook_type !== "status.updated") {
        return c.json(actionSuccess({ message: "Webhook type not processed" }), 200);
      }

      return await withVerificationLock(vendor_data, async () => {
      const companyVerificationLogRecord = await getCompanyVerificationLog(vendor_data);
      if (!companyVerificationLogRecord) {
        return c.json(actionFailure("Company verification log not found"), 404);
      }
      if (isFinalVerificationStatus(companyVerificationLogRecord.status)) {
        return c.json(actionSuccess({ message: "Verification status not changed (already finalized)" }), 200);
      }

      const verificationProofReference = session_id;
      const lastManualReview = decision?.reviews?.find(r => r.new_status !== null);

      let isVerified = false;
      if (lastManualReview) {
        isVerified = lastManualReview.new_status === "Approved";
      } else if (status === "Approved") {
        const diditFirstName = decision?.id_verification?.first_name;
        const diditLastName = decision?.id_verification?.last_name;
        const storedFirstName = companyVerificationLogRecord.firstName;
        const storedLastName = companyVerificationLogRecord.lastName;

        if (diditFirstName && diditLastName && storedFirstName && storedLastName) { // We don't check if the names match anymore, because Didit does it for us now through the expected_details parameter
          isVerified = true;
        }
      } else if (status === "In Review") {
        await db
          .update(companyVerificationLog)
          .set({ status: "inReview" })
          .where(eq(companyVerificationLog.id, companyVerificationLogRecord.id));
        return c.json(actionSuccess({ message: "Verification status updated to in review" }), 200);
      } else if (status === "Not Started" || status === "In Progress") {
        return c.json(actionSuccess({ message: "Verification status not changed (not started)" }), 200);
      }

      const company = await getCompanyById(companyVerificationLogRecord.companyId);
      if (!company) {
        return c.json(actionFailure("Company not found"), 404);
      }

      if (!isVerified && !lastManualReview && company.isVerified) {
        console.log(`Ignoring automated rejection for already-verified company ${companyVerificationLogRecord.companyId}`);
        return c.json(actionSuccess({ message: "Verification status not changed (already verified)" }), 200);
      }

      // The identity is proven; whether the person may act for the company is not,
      // where the company's register leaves that to support.
      if (isVerified && await holdVerificationForRepresentativeReview({
        log: companyVerificationLogRecord,
        company,
        verificationProofReference,
      })) {
        return c.json(actionSuccess({ message: "Verification is held for a review of the representative's authority" }), 200);
      }

      if (isVerified && await requiresArratechKycReview(company)) {
        const kycReview = await startArratechKycReview({
          companyVerificationLogId: companyVerificationLogRecord.id,
          company,
          verificationProofReference,
        });
        return c.json(
          actionSuccess({
            message:
              kycReview.status === "inReview"
                ? "Verification is awaiting platform activation"
                : "Verification status not changed (already finalized)",
          }),
          200
        );
      }

      const result = await finalizeCompanyVerification({
        companyVerificationLogId: companyVerificationLogRecord.id,
        company,
        status: isVerified ? "verified" : "rejected",
        verificationProofReference,
        rejectionReason: lastManualReview?.comment?.trim(),
      });

      if (lastManualReview && result.status === "verified") {
        await sendManualVerificationEmail({
          teamId: company.teamId,
          companyName: company.name,
          isSmpRecipient: company.isSmpRecipient,
        });
      }

      if (lastManualReview && result.status === "rejected") {
        await sendManualVerificationDeclinedEmail({
          teamId: company.teamId,
          companyName: company.name,
          reason: result.errorMessage,
          verificationUrl: result.errorMessage ? await createRetryVerificationUrl(company, companyVerificationLogRecord.returnUrl) : null,
        });
      }

      return c.json(actionSuccess({ message: result.status === "error" ? "Verification completed with activation error" : "Verification status updated" }), 200);
      });
    } catch (error) {
      if (error instanceof VerificationBusyError) {
        return c.json(actionFailure(error.message), 503);
      }
      console.error("Error processing Didit webhook:", error);
      if (error instanceof UserFacingError) {
        return c.json(actionFailure(error), 400);
      }
      return c.json(actionFailure("Unknown error"), 500);
    }
  }
);

/**
 * A new session for the company, so a team told why its verification was declined
 * can verify again straight from the email. Without one the email still goes out,
 * pointing them to support instead. The new session keeps the declined one's return
 * URL, so the representative still lands back in the partner's app.
 */
async function createRetryVerificationUrl(
  company: { id: string; teamId: string },
  returnUrl: string | null
): Promise<string | null> {
  try {
    const { verificationUrl } = await createCompanyVerificationLog({
      teamId: company.teamId,
      companyId: company.id,
      inheritedReturnUrl: returnUrl,
    });
    return verificationUrl;
  } catch (error) {
    console.error(`Could not create a new verification session for company ${company.id}:`, error);
    return null;
  }
}

export default server;
