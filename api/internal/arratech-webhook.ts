import { Server } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { describeRoute } from "hono-openapi";
import { createHmac, timingSafeEqual } from "crypto";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@recommand/db";
import { transmittedDocuments } from "@peppol/db/schema";
import { isUniqueViolation } from "@peppol/utils/db-errors";
import { UserFacingError } from "@peppol/utils/util";
import { downloadBusinessDocument } from "@peppol/data/at/ap";
import { resolveArratechEnvelope } from "@peppol/data/at/transaction-envelope";
import { getArratechConfig } from "@peppol/data/at/client";
import { findCompanyByPeppolId } from "@peppol/data/companies";
import { recordProviderSentTransaction } from "@peppol/data/provider-sent";
import {
  applyProviderDeliveryReport,
  arratechFailure,
} from "@peppol/data/deliveries";
import { receivingPipeline } from "@peppol/utils/pipelines/receiving";
import { sendSystemAlert } from "@peppol/utils/system-notifications/telegram";

const server = new Server();

const RECEIVED_EVENT_TYPE = "transaction.received";
const SENT_EVENT_TYPE = "transaction.sent";
// Reported for an outbound transaction the API accepted that then failed validation
// or delivery. Neither of the events above is emitted for it, so this one is what
// tells us a send did not arrive.
const SEND_FAILED_EVENT_TYPE = "transaction.send_failed";
// Reported for an inbound transaction the provider accepted from the network but could
// not process. No transaction.received follows, so without it the document's failure
// is invisible to us while its sender believes it was delivered.
const RECEIVE_FAILED_EVENT_TYPE = "transaction.receive_failed";

const PROCESSED_EVENT_TYPES: ReadonlySet<string> = new Set([
  RECEIVED_EVENT_TYPE,
  SENT_EVENT_TYPE,
  SEND_FAILED_EVENT_TYPE,
  RECEIVE_FAILED_EVENT_TYPE,
]);

// The provider reports a duplicate separately from the original transaction.
const DUPLICATE_CATEGORY = "DUPLICATE";

// The provider's customer-facing error for a failed transaction. Present on a failure
// event only when the provider has details, and omitted rather than null otherwise.
// Mapped to a delivery failure by its category (see data/deliveries/model).
const serviceErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  category: z.string(),
});

// Every field but the transaction id and its status is omitted from a transaction
// event when it does not apply, which for a failure can be most of them: a document
// refused before it was routed has no access point or addressing to report.
const failedTransactionPayloadSchema = z.object({
  id: z.string(),
  transactionStatus: z.string().optional(),
  apId: z.string().optional(),
  docInstanceId: z.string().optional(),
  // Addressing is informational. Missing or invalid metadata must not drop a failure report.
  senderId: z.string().optional().catch(undefined),
  receiverId: z.string().optional().catch(undefined),
  docTypeId: z.string().optional().catch(undefined),
  serviceError: serviceErrorSchema.optional(),
});

// The access point every company on this provider sends through, and therefore the
// provider that reported the transactions this webhook queues.
const ARRATECH_ACCESS_POINT_PROVIDER = "at-shared-ap-fr" as const;

function matchesSignature(secret: string, rawBody: string, signature: string): boolean {
  const hmac = createHmac("sha256", secret);
  const expectedSignature = hmac.update(rawBody).digest("hex");

  const expectedSignatureBuffer = Buffer.from(expectedSignature, "utf8");
  const providedSignatureBuffer = Buffer.from(signature, "utf8");

  return (
    expectedSignatureBuffer.length === providedSignatureBuffer.length &&
    timingSafeEqual(expectedSignatureBuffer, providedSignatureBuffer)
  );
}

// The transaction's apId tells us which of our configured access points (and
// therefore which network) it belongs to. Both networks are checked so that an
// access point shared by a misconfiguration is reported as ambiguous instead of
// defaulting to production.
function resolveUseTestNetwork(apId: string): boolean | null {
  const matches: boolean[] = [];
  for (const useTestNetwork of [false, true]) {
    try {
      if (getArratechConfig(useTestNetwork).apRef === apId) {
        matches.push(useTestNetwork);
      }
    } catch {
      // Network not configured in this environment
    }
  }

  if (matches.length !== 1) {
    if (matches.length > 1) {
      console.error(
        "Ambiguous Arratech access point:",
        apId,
        "- ARRATECH_AP_REF and ARRATECH_TEST_AP_REF must be different values"
      );
    }
    return null;
  }

  return matches[0]!;
}

async function findTransmittedDocument(
  apTransactionId: string,
  direction: "incoming" | "outgoing"
): Promise<{ id: string } | undefined> {
  return await db
    .select({ id: transmittedDocuments.id })
    .from(transmittedDocuments)
    .where(
      and(
        eq(transmittedDocuments.apTransactionId, apTransactionId),
        eq(transmittedDocuments.direction, direction)
      )
    )
    .limit(1)
    .then((rows) => rows[0]);
}

type FailedTransaction = z.infer<typeof failedTransactionPayloadSchema>;

/**
 * An inbound document the provider could not process never reaches us, so the failure
 * is reported to support against the company it was addressed to. It is not stored as
 * a document and no customer event is published: there is no document to point at,
 * and whether the provider can still hand it over is not known.
 */
async function reportReceiveFailure(
  failed: FailedTransaction,
  useTestNetwork: boolean
): Promise<{ message: string }> {
  if (await findTransmittedDocument(failed.id, "incoming")) {
    console.log("Arratech reported a receive failure for a transaction we received:", failed.id);
    return { message: "Already received" };
  }

  const error = failed.serviceError;
  console.warn("Arratech could not receive transaction:", failed.id, failed.receiverId ?? "no receiver", error?.code, error?.category);
  if (error?.category === DUPLICATE_CATEGORY) {
    return { message: "Duplicate" };
  }

  const company = failed.receiverId
    ? await findCompanyByPeppolId({
        peppolId: failed.receiverId,
        useTestNetwork,
        requireSmpRecipient: true,
      }).catch(() => undefined)
    : undefined;
  const receiver = company
    ? `${company.name} (company ${company.id}, team ${company.teamId})`
    : failed.receiverId || "an unreported receiver";
  sendSystemAlert(
    "Arratech Receive Failed",
    `Arratech could not process inbound transaction ${failed.id} for ${receiver} ` +
      `(${useTestNetwork ? "test network" : "production"}). No local receipt was found at the time of this report. ` +
      `Sender: ${failed.senderId ?? "not reported"}. Document type: ${failed.docTypeId ?? "not reported"}. ` +
      (error ? `Error ${error.code} (${error.category}).` : "No error details were reported."),
    "error"
  );
  return { message: "Receive failure reported" };
}

server.post(
  "/arratech",
  describeRoute({ hide: true, security: [] }),
  async (c) => {
    console.log("Received Arratech webhook");
    const webhookSecret = process.env.ARRATECH_WEBHOOK_SECRET;
    const testWebhookSecret = process.env.ARRATECH_TEST_WEBHOOK_SECRET;
    if (!webhookSecret && !testWebhookSecret) {
      console.error("ARRATECH_WEBHOOK_SECRET environment variable is not set");
      return c.json(actionFailure("Webhook secret not configured"), 500);
    }

    try {
      const rawBody = await c.req.raw.clone().text();
      const signature = c.req.header("x-arratech-webhook-sign");

      if (!signature) {
        return c.json(actionFailure("Missing signature"), 401);
      }

      const matchesProductionSecret =
        !!webhookSecret && matchesSignature(webhookSecret, rawBody, signature);
      const matchesTestSecret =
        !!testWebhookSecret && matchesSignature(testWebhookSecret, rawBody, signature);
      if (!matchesProductionSecret && !matchesTestSecret) {
        return c.json(actionFailure("Invalid signature"), 401);
      }

      const arratechWebhookSchema = z.object({
        id: z.string(),
        eventType: z.string(),
        payload: z.unknown(),
      });

      const parseResult = arratechWebhookSchema.safeParse(JSON.parse(rawBody));
      if (!parseResult.success) {
        console.error("Invalid webhook payload:", parseResult.error);
        return c.json(actionFailure("Invalid webhook payload: " + parseResult.error.message), 400);
      }

      const eventType = parseResult.data.eventType;
      if (!PROCESSED_EVENT_TYPES.has(eventType)) {
        console.log("Ignoring Arratech webhook event type:", eventType);
        return c.json(actionSuccess({ message: "Event type not processed" }), 200);
      }

      if (eventType === SEND_FAILED_EVENT_TYPE || eventType === RECEIVE_FAILED_EVENT_TYPE) {
        const failedResult = failedTransactionPayloadSchema.safeParse(parseResult.data.payload);
        if (!failedResult.success) {
          console.error("Invalid failed transaction payload:", failedResult.error);
          return c.json(actionFailure("Invalid transaction payload: " + failedResult.error.message), 400);
        }
        const failed = failedResult.data;

        // A failure event may omit the access point. The signature then decides the
        // network on its own, which it can only do when exactly one secret matched;
        // when the access point is reported it has to agree with the signature, as
        // for every other event.
        let useTestNetwork: boolean;
        if (failed.apId !== undefined) {
          const resolved = resolveUseTestNetwork(failed.apId);
          if (resolved === null) {
            console.warn("Ignoring Arratech webhook for unknown access point:", failed.apId);
            return c.json(actionSuccess({ message: "Unknown access point" }), 200);
          }
          if (resolved ? !matchesTestSecret : !matchesProductionSecret) {
            return c.json(actionFailure("Signature does not match the access point's network"), 401);
          }
          useTestNetwork = resolved;
        } else if (matchesProductionSecret !== matchesTestSecret) {
          useTestNetwork = matchesTestSecret;
        } else {
          console.error(
            "Cannot tell which network an Arratech failure event without an access point belongs to",
            "- ARRATECH_WEBHOOK_SECRET and ARRATECH_TEST_WEBHOOK_SECRET must be different values"
          );
          return c.json(actionFailure("Ambiguous webhook network"), 400);
        }

        if (eventType === RECEIVE_FAILED_EVENT_TYPE) {
          return c.json(actionSuccess(await reportReceiveFailure(failed, useTestNetwork)), 200);
        }

        // The transaction had been accepted, so its delivery is pending; this report
        // is what fails it.
        const outcome = await applyProviderDeliveryReport({
          channel: "peppol",
          provider: ARRATECH_ACCESS_POINT_PROVIDER,
          providerTransactionId: failed.id,
          useTestNetwork,
          status: "failed",
          failure: arratechFailure(failed.serviceError),
          eventId: parseResult.data.id,
          eventType,
          payload: (parseResult.data.payload ?? {}) as Record<string, unknown>,
        }, () => resolveArratechEnvelope(failed.id, useTestNetwork));
        return c.json(actionSuccess({ outcome }), 200);
      }

      const transactionPayloadSchema = z.object({
        id: z.string(),
        apId: z.string(),
        senderId: z.string(),
        receiverId: z.string(),
        docTypeId: z.string(),
        processId: z.string(),
        senderCountry: z.string().optional(),
        docInstanceId: z.string().optional(),
        transactionStatus: z.string().optional(),
      });

      const payloadResult = transactionPayloadSchema.safeParse(parseResult.data.payload);
      if (!payloadResult.success) {
        console.error("Invalid transaction payload:", payloadResult.error);
        return c.json(actionFailure("Invalid transaction payload: " + payloadResult.error.message), 400);
      }

      const payload = payloadResult.data;

      const useTestNetwork = resolveUseTestNetwork(payload.apId);
      if (useTestNetwork === null) {
        console.warn("Ignoring Arratech webhook for unknown access point:", payload.apId);
        return c.json(actionSuccess({ message: "Unknown access point" }), 200);
      }

      // The signature must come from the webhook secret belonging to the same
      // network as the transaction's access point.
      if (useTestNetwork ? !matchesTestSecret : !matchesProductionSecret) {
        return c.json(actionFailure("Signature does not match the access point's network"), 401);
      }

      if (eventType === SENT_EVENT_TYPE) {
        // The event fires on successful delivery, but the status is checked when it is
        // reported so a failed transaction is never stored as a sent document.
        if (
          payload.transactionStatus &&
          payload.transactionStatus.toUpperCase() !== "COMPLETED"
        ) {
          return c.json(actionSuccess({ message: "Transaction not completed" }), 200);
        }

        // Arratech reports every outbound transaction, including the ones our own
        // sending pipeline created. Those are recognised by the envelope claim their
        // send wrote before the document ever reached Arratech, so only the documents
        // Arratech sent on our behalf are recorded here (see data/provider-sent).
        const outcome = await recordProviderSentTransaction({
          c,
          accessPointProvider: ARRATECH_ACCESS_POINT_PROVIDER,
          apTransactionId: payload.id,
          useTestNetwork,
          senderId: payload.senderId,
          receiverId: payload.receiverId,
          docTypeId: payload.docTypeId,
          processId: payload.processId,
          senderCountry: payload.senderCountry ?? null,
          docInstanceId: payload.docInstanceId ?? null,
        });

        // A completed transaction is a delivered document, whoever sent it: the
        // delivery our own send left pending is confirmed here, and the delivery a
        // document recorded from this report just got is confirmed the same way.
        const delivery = await applyProviderDeliveryReport({
          channel: "peppol",
          provider: ARRATECH_ACCESS_POINT_PROVIDER,
          providerTransactionId: payload.id,
          useTestNetwork,
          status: "delivered",
          failure: null,
          eventId: parseResult.data.id,
          eventType,
          payload: (parseResult.data.payload ?? {}) as Record<string, unknown>,
        });

        return c.json(actionSuccess({ outcome, delivery }), 200);
      }

      if (await findTransmittedDocument(payload.id, "incoming")) {
        return c.json(actionSuccess({ message: "Already processed" }), 200);
      }

      const document = await downloadBusinessDocument({
        transactionId: payload.id,
        useTestNetwork,
      });
      if (!document) {
        return c.json(actionFailure("Failed to download business document"), 502);
      }

      // Arratech has delivered this document and has nowhere else to put it, so a
      // receipt we cannot complete is never answered as a bad request: that could end
      // the provider's retries and lose the document. It is answered as a server error
      // instead, and we are alerted, whatever the cause (an unknown company included).
      try {
        await receivingPipeline({
          senderId: payload.senderId,
          receiverId: payload.receiverId,
          docTypeId: payload.docTypeId,
          processId: payload.processId,
          countryC1: payload.senderCountry ?? "",
          body: document.body,
          contentType: document.contentType,
          useTestNetwork,
          sbdhInstanceIdentifier: payload.docInstanceId ?? null,
          as4MessageId: null,
          as4ConversationId: null,
          apTransactionId: payload.id,
        });
      } catch (error) {
        // A concurrent retry may have committed between our initial check and insert.
        // Confirm this transaction was received before acknowledging a unique violation.
        if (isUniqueViolation(error) || (error instanceof Error && isUniqueViolation(error.cause))) {
          if (await findTransmittedDocument(payload.id, "incoming").catch(() => undefined)) {
            return c.json(actionSuccess({ message: "Already processed" }), 200);
          }
        }
        // Query errors can include the entire invoice in their parameters.
        console.error("Failed to receive Arratech transaction:", payload.id);
        sendSystemAlert(
          "Arratech Receipt Failed",
          `Could not receive transaction ${payload.id} for ${payload.receiverId} (${useTestNetwork ? "test network" : "production"}). ` +
            "Check whether a retry succeeds and investigate the transaction if it remains missing.",
          "error"
        );
        return c.json(actionFailure("Failed to receive the document"), 500);
      }

      return c.json(actionSuccess(), 200);
    } catch (error) {
      console.error("Error processing Arratech webhook:", error);
      if (error instanceof UserFacingError) {
        return c.json(actionFailure(error), 400);
      }
      return c.json(actionFailure("Unknown error"), 500);
    }
  }
);

export default server;
