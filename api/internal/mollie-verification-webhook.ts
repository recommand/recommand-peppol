import { Server } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { describeRoute } from "hono-openapi";
import { syncVerificationPayment } from "@peppol/data/verification-payment";

const server = new Server();

// Mollie calls this when the €0.01 iDEAL payment of a Dutch company verification
// changes. The call carries only the payment's id and is not signed, so nothing in it
// is trusted: the payment is read back from Mollie with our own key. Mollie is
// answered 200 for an id we do not know too, so the answer tells a caller nothing.
server.post(
  "/mollie-verification",
  describeRoute({ hide: true, security: [] }),
  async (c) => {
    let paymentId: unknown;
    try {
      paymentId = (await c.req.parseBody()).id;
    } catch {
      return c.json(actionFailure("Invalid webhook payload"), 400);
    }
    if (typeof paymentId !== "string" || !paymentId) {
      return c.json(actionFailure("Missing payment id"), 400);
    }
    try {
      await syncVerificationPayment(paymentId);
      return c.json(actionSuccess({}), 200);
    } catch (error) {
      // Mollie retries a webhook that is not answered with 200.
      console.error(`Error processing Mollie verification webhook for payment ${paymentId}:`, error);
      return c.json(actionFailure("Unknown error"), 500);
    }
  }
);

export default server;
