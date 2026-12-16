import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import {
  COMPANY_ID,
  TEAM_ID,
  connectTestDatabase,
  deliveryStatusEventRows,
  seedDelivery,
  seedDeliveryStatusRule,
  seedDocument,
  seedTeamAndCompany,
  testDatabaseUrl,
  truncateDocumentData,
} from "./harness";

// Retrying a delivery against a real PostgreSQL: what it writes for the new delivery,
// whether it is billed, what the customer is told, and which deliveries it refuses.
// The access point and mail service are stand-ins that record what they were asked.

let pool: Pool;
let retry: typeof import("../../data/deliveries/retry");
type Channels = import("../../data/deliveries/retry").RetryChannels;

const sent: { channel: string; to: string }[] = [];

function channels(overrides: Partial<Channels> = {}): Channels {
  return {
    async sendAs4(_provider, options) {
      sent.push({ channel: "peppol", to: options.receiverId });
      return {
        ok: true,
        peppolMessageId: "msg-retry",
        peppolConversationId: "conv-retry",
        receivedPeppolSignalMessage: "<Signal/>",
        sbdhInstanceIdentifier: "env-retry",
        apTransactionId: null,
      };
    },
    async simulateSendAs4(options) {
      sent.push({ channel: "simulated", to: options.receiverId });
    },
    async isRecipientUnregistered() {
      return false;
    },
    async sendEmail(options) {
      sent.push({ channel: "email", to: options.to });
      return { messageId: "postmark-retry" };
    },
    async playgroundMemberAddresses() {
      return [];
    },
    ...overrides,
  };
}

const ownAccessPoint = { id: COMPANY_ID, country: "BE", accessPointProvider: "recommand-ap1" as const };
const production = { isPlayground: false, useTestNetwork: false };

async function seedSentDocument(id = "doc_1") {
  await seedDocument(pool, { id, envelopeId: "env-1" });
  await pool.query(`UPDATE peppol_transmitted_documents SET xml = '<Invoice/>', xml_location = 'db' WHERE id = $1`, [id]);
}

async function usageIds() {
  const { rows } = await pool.query(`SELECT id FROM peppol_transfer_events ORDER BY id`);
  return rows.map((row) => row.id as string);
}

async function deliveryRow(id: string) {
  const { rows } = await pool.query(`SELECT * FROM peppol_document_deliveries WHERE id = $1`, [id]);
  return rows[0];
}

describe.skipIf(!testDatabaseUrl)("retrying a delivery against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    mock.module("@peppol/utils/system-notifications/telegram", () => ({ sendSystemAlert: () => {} }));
    (await import("../../lib/event-types")).registerPeppolEventTypes();
    retry = await import("../../data/deliveries/retry");
    await seedTeamAndCompany(pool);
    await seedDeliveryStatusRule(pool);
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    sent.length = 0;
    await truncateDocumentData(pool);
  });

  const input = (deliveryId: string, overrides: Partial<Parameters<typeof retry.retryDocumentDelivery>[0]> = {}) => ({
    teamId: TEAM_ID,
    documentId: "doc_1",
    deliveryId,
    company: ownAccessPoint,
    team: production,
    starter: { kind: "member" as const, userId: "usr_1" },
    ...overrides,
  });

  it("sends a delivered document again as a new, billed delivery of the same document", async () => {
    await seedSentDocument();
    await seedDelivery(pool, { id: "dlv_sent", documentId: "doc_1", status: "delivered" });

    const result = await retry.retryDocumentDelivery(input("dlv_sent"), channels());

    expect(result.kind).toBe("retried");
    if (result.kind !== "retried") return;
    expect(sent).toEqual([{ channel: "peppol", to: "0208:987654321" }]);
    expect(result.documentId).toBe("doc_1");
    expect(result.delivery).toMatchObject({
      channel: "peppol",
      address: "0208:987654321",
      // Our own access point returns the receipt in the send.
      status: "delivered",
      retryOfDeliveryId: "dlv_sent",
      startedBy: { type: "member", name: null },
      references: { peppolMessageId: "msg-retry", peppolConversationId: "conv-retry", envelopeId: "env-retry" },
    });
    expect((await deliveryRow(result.delivery.id)).received_peppol_signal_message).toBe("<Signal/>");
    // The first delivery stands as it was.
    expect((await deliveryRow("dlv_sent")).status).toBe("delivered");
    expect(await usageIds()).toEqual([`te_doc_1_outgoing_peppol_${result.delivery.id}`]);

    const events = await deliveryStatusEventRows(pool);
    expect(events).toHaveLength(1);
    expect(events[0]!.payload.payload).toMatchObject({
      deliveryId: result.delivery.id,
      channel: "peppol",
      status: "delivered",
      previousStatus: null,
      envelopeId: "env-retry",
    });
  });

  it("finds the document by a retried delivery's envelope", async () => {
    await seedSentDocument();
    await seedDelivery(pool, { id: "dlv_sent", documentId: "doc_1", status: "failed" });
    await retry.retryDocumentDelivery(input("dlv_sent"), channels());

    const { getTransmittedDocuments } = await import("../../data/transmitted-documents");
    const byRetry = await getTransmittedDocuments(TEAM_ID, { envelopeId: "env-retry" });
    const byFirst = await getTransmittedDocuments(TEAM_ID, { envelopeId: "env-1" });
    expect(byRetry.documents.map((document) => document.id)).toEqual(["doc_1"]);
    expect(byFirst.documents.map((document) => document.id)).toEqual(["doc_1"]);
  });

  it("records a refused retry as a failed delivery, without billing it", async () => {
    await seedSentDocument();
    await seedDelivery(pool, { id: "dlv_sent", documentId: "doc_1", status: "failed", failureCategory: "transport" });

    const result = await retry.retryDocumentDelivery(
      input("dlv_sent"),
      channels({
        async sendAs4() {
          return {
            ok: false,
            peppolMessageId: null,
            peppolConversationId: null,
            receivedPeppolSignalMessage: null,
            sbdhInstanceIdentifier: null,
            sendingException: { message: "Refused by the access point", category: "validation" },
          };
        },
      })
    );

    expect(result.kind === "retried" && result.delivery).toMatchObject({
      status: "failed",
      failure: { category: "validation", message: "Refused by the access point" },
    });
    expect(await usageIds()).toEqual([]);
    expect((await deliveryStatusEventRows(pool))[0]!.payload.payload).toMatchObject({ status: "failed", previousStatus: null });
  });

  it("does not send to a recipient the network does not know", async () => {
    await seedSentDocument();
    await seedDelivery(pool, { id: "dlv_sent", documentId: "doc_1", status: "failed" });

    const result = await retry.retryDocumentDelivery(
      input("dlv_sent"),
      channels({ isRecipientUnregistered: async () => true })
    );

    expect(sent).toEqual([]);
    expect(result.kind === "retried" && result.delivery.failure?.category).toBe("recipient_not_found");
    expect(await usageIds()).toEqual([]);
  });

  it("does not bill a retry support started", async () => {
    await seedSentDocument();
    await seedDelivery(pool, { id: "dlv_sent", documentId: "doc_1", status: "delivered" });

    const result = await retry.retryDocumentDelivery(
      input("dlv_sent", { starter: { kind: "support", userId: "usr_support" } }),
      channels()
    );

    expect(result.kind === "retried" && result.delivery.startedBy).toEqual({ type: "support", name: null });
    expect(await usageIds()).toEqual([]);
  });

  it("mails an email delivery again to the same address, billed per address and delivery", async () => {
    await seedSentDocument();
    await seedDelivery(pool, { id: "dlv_mail", documentId: "doc_1", channel: "email", address: "ap@example.com", status: "delivered" });

    const result = await retry.retryDocumentDelivery(input("dlv_mail"), channels());

    expect(sent).toEqual([{ channel: "email", to: "ap@example.com" }]);
    expect(result.kind === "retried" && result.delivery).toMatchObject({
      channel: "email",
      address: "ap@example.com",
      status: "pending",
      references: { messageId: "postmark-retry" },
      beingChecked: true,
      retryable: false,
      notRetryableReason: "being_checked",
    });
    const [usage] = await usageIds();
    expect(usage).toStartWith("te_doc_1_outgoing_email_");
    expect(usage).toEndWith(result.kind === "retried" ? result.delivery.id : "");
  });

  it("writes the retried email as the send wrote it: its subject, body and reply-to", async () => {
    await seedSentDocument();
    await pool.query(
      `UPDATE peppol_transmitted_documents SET email_content = $1 WHERE id = 'doc_1'`,
      [JSON.stringify({ subject: "Invoice 42 from Acme", htmlBody: "<p>Hello</p>", replyTo: "books@acme.example" })]
    );
    await seedDelivery(pool, { id: "dlv_mail", documentId: "doc_1", channel: "email", address: "ap@example.com", status: "failed" });
    const mails: Record<string, unknown>[] = [];
    const recording = channels({
      async sendEmail(options) {
        mails.push(options);
        return { messageId: "postmark-retry" };
      },
    });

    await retry.retryDocumentDelivery(input("dlv_mail"), recording);

    expect(mails[0]).toMatchObject({ subject: "Invoice 42 from Acme", htmlBody: "<p>Hello</p>", replyTo: "books@acme.example" });
  });

  it("uses what a waiting fallback holds for a document sent before the email was kept, else the defaults", async () => {
    await seedSentDocument();
    await pool.query(
      `UPDATE peppol_transmitted_documents SET email_fallback = $1 WHERE id = 'doc_1'`,
      [JSON.stringify({ to: ["ap@example.com"], subject: "Fallback subject", replyTo: "books@acme.example" })]
    );
    await seedSentDocument("doc_2");
    await seedDelivery(pool, { id: "dlv_mail_1", documentId: "doc_1", channel: "email", address: "ap@example.com", status: "failed" });
    await seedDelivery(pool, { id: "dlv_mail_2", documentId: "doc_2", channel: "email", address: "ap@example.com", status: "failed" });
    const mails: Record<string, unknown>[] = [];
    const recording = channels({
      async sendEmail(options) {
        mails.push(options);
        return { messageId: `postmark-retry-${mails.length}` };
      },
    });

    await retry.retryDocumentDelivery(input("dlv_mail_1"), recording);
    await retry.retryDocumentDelivery(input("dlv_mail_2", { documentId: "doc_2" }), recording);

    expect(mails[0]).toMatchObject({ subject: "Fallback subject", replyTo: "books@acme.example" });
    expect(mails[1]).toMatchObject({ subject: undefined, htmlBody: undefined, replyTo: undefined });
  });

  it("refuses a delivery that is still being checked, and the one it would overlap", async () => {
    await seedSentDocument();
    await seedDelivery(pool, { id: "dlv_failed", documentId: "doc_1", status: "failed" });
    await seedDelivery(pool, {
      id: "dlv_checking",
      documentId: "doc_1",
      status: "pending",
      provider: "at-shared-ap-fr",
      providerTransactionId: "tx-1",
    });
    await pool.query(`UPDATE peppol_document_deliveries SET created_at = now() - interval '1 hour' WHERE id = 'dlv_failed'`);

    expect(await retry.retryDocumentDelivery(input("dlv_checking"), channels())).toEqual({
      kind: "not_retryable",
      status: "pending",
      reason: "being_checked",
    });
    expect(await retry.retryDocumentDelivery(input("dlv_failed"), channels())).toEqual({
      kind: "not_retryable",
      status: "failed",
      reason: "retry_in_progress",
    });

    // Once checking stopped, the outcome is unknown and it can be retried.
    await pool.query(`UPDATE peppol_document_deliveries SET reconciliation_ended_at = now() WHERE id = 'dlv_checking'`);
    expect((await retry.retryDocumentDelivery(input("dlv_checking"), channels())).kind).toBe("retried");
    expect(sent).toHaveLength(1);
  });

  it("finds nothing of another team", async () => {
    await seedSentDocument();
    await seedDelivery(pool, { id: "dlv_sent", documentId: "doc_1", status: "delivered" });

    expect(await retry.retryDocumentDelivery(input("dlv_sent", { teamId: "team_other" }), channels())).toEqual({
      kind: "not_found",
    });
    expect(await retry.retryDocumentDelivery(input("dlv_missing"), channels())).toEqual({ kind: "not_found" });
    expect(sent).toEqual([]);
  });
});
