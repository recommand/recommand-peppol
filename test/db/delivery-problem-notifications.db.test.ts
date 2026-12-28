import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import {
  COMPANY_ID,
  TEAM_ID,
  connectTestDatabase,
  seedDelivery,
  seedDocument,
  seedTeamAndCompany,
  testDatabaseUrl,
  truncateDocumentData,
} from "./harness";

type Send = Parameters<typeof import("../../data/record-outgoing-document").recordOutgoingDocument>[0];
type PeppolDelivery = Extract<Send["delivery"], { kind: "peppol" }>;

let pool: Pool;
let applyProviderDeliveryReport: typeof import("../../data/deliveries").applyProviderDeliveryReport;
let recordOutgoingDocument: typeof import("../../data/record-outgoing-document").recordOutgoingDocument;
let notifyUnknownOutcomes: typeof import("../../data/notifications/delivery-problems").notifyUnknownOutcomes;
let processNotificationDeliveries: typeof import("@core/data/notifications").processNotificationDeliveries;
let setTeamNotificationPreference: typeof import("@core/data/notifications/preferences").setTeamNotificationPreference;
let kind: string;

const emails: { html: string; subject: string; to: string }[] = [];
const subjects = () => emails.map((email) => email.subject);
const alerts: string[] = [];
/** The addresses the mail service refuses. */
const refused = new Set<string>();
const HOUR_MS = 60 * 60 * 1000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR_MS);

const turnOn = (userId = "usr_anna", channels = ["email"]) => setTeamNotificationPreference(userId, TEAM_ID, kind, channels);

/** As if the emails so far went out more than 15 minutes ago. */
const endGroupInterval = () => pool.query("UPDATE notification_deliveries SET sent_at = sent_at - interval '16 minutes'");

let documentCount = 0;
type SeededDelivery = { address?: string; channel?: "email" | "peppol"; pendingHours?: number; status?: "delivered" | "failed" | "pending" };
/** A document that was sent before, with its deliveries `<id>_0`, `<id>_1`... */
async function sent(deliveries: SeededDelivery[], emailFallback?: { to: string[] }) {
  documentCount += 1;
  const id = `doc_${documentCount}`;
  await seedDocument(pool, { emailFallback, id });
  await pool.query("UPDATE peppol_transmitted_documents SET parsed = $2 WHERE id = $1", [
    id,
    JSON.stringify({ buyer: { name: "Staalbouw Lemmens" }, invoiceNumber: `INV-${documentCount}` }),
  ]);
  for (const [index, { address, channel = "peppol", pendingHours = 0, status }] of deliveries.entries()) {
    const deliveryId = `${id}_${index}`;
    await seedDelivery(pool, { address, channel, documentId: id, id: deliveryId, provider: "test", providerTransactionId: deliveryId, status });
    await pool.query("UPDATE peppol_document_deliveries SET status_changed_at = $2 WHERE id = $1", [deliveryId, ago(pendingHours)]);
  }

  return { id, number: `INV-${documentCount}` };
}

/** What the provider says became of a delivery. */
const report = (deliveryId: string, status: "delivered" | "failed", channel: "email" | "peppol" = "peppol") =>
  applyProviderDeliveryReport({
    channel,
    eventId: null,
    eventType: null,
    failure: status === "failed" ? { category: "recipient_not_found", message: null, providerCode: null } : null,
    payload: {},
    provider: "test",
    providerTransactionId: deliveryId,
    status,
    useTestNetwork: false,
  });

/** Records a document as the send pipeline does, right after its transmissions. */
const record = (delivery: Partial<PeppolDelivery>) => {
  documentCount += 1;
  return recordOutgoingDocument({
    c: null,
    company: { accessPointProvider: "recommand-ap1", country: "FR", id: COMPANY_ID, name: "Example SARL", smpProvider: "at-shared-smp-fr" } as Send["company"],
    delivery: { as4Response: null, emailRecipients: [], kind: "peppol", sentPeppol: true, ...delivery },
    document: { countryC1: "FR", docTypeId: "d", parsed: null, processId: "p", receiverId: "0208:987654321", senderId: "0225:1", type: "invoice", xml: "<Invoice/>" },
    id: `doc_${documentCount}`,
    inputFormat: "json_api",
    teamId: TEAM_ID,
  });
};

describe.skipIf(!testDatabaseUrl)("delivery problem notifications against PostgreSQL", () => {
  beforeAll(async () => {
    process.env.BASE_URL = "https://app.example.test";
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    mock.module("@peppol/utils/system-notifications/telegram", () => ({ sendSystemAlert: (title: string) => alerts.push(title) }));
    mock.module("@peppol/data/send-document-notifications", () => ({ sendOutgoingDocumentNotifications: async () => {} }));
    mock.module("@peppol/data/email/send-email", () => ({
      sendDocumentEmail: async ({ metadata, to }: { metadata: Record<string, string>; to: string }) => {
        if (refused.has(to)) throw new Error("Refused");
        return { messageId: `msg-${metadata.deliveryId}` };
      },
    }));
    const { render } = await import("@react-email/render");
    const notifications = await import("@core/data/notifications");
    ({ processNotificationDeliveries } = notifications);
    notifications.setNotificationEmailSender(async ({ email, subject, to }) => {
      emails.push({ html: await render(email as Parameters<typeof render>[0]), subject, to });
    });
    ({ setTeamNotificationPreference } = await import("@core/data/notifications/preferences"));
    await import("@peppol/lib/permissions");
    (await import("@peppol/lib/event-types")).registerPeppolEventTypes();
    const topic = await import("@peppol/data/notifications/delivery-problems");
    kind = topic.DELIVERY_PROBLEM_KIND;
    ({ notifyUnknownOutcomes } = topic);
    topic.registerDeliveryProblemNotifications();
    ({ applyProviderDeliveryReport } = await import("@peppol/data/deliveries"));
    ({ recordOutgoingDocument } = await import("@peppol/data/record-outgoing-document"));
    await seedTeamAndCompany(pool);
    await pool.query("INSERT INTO users (id, email, password_hash, language) VALUES ('usr_anna', 'anna@example.com', 'unused', 'en'), ('usr_bert', 'bert@example.com', 'unused', 'en')");
    await pool.query("INSERT INTO team_members (team_id, user_id) VALUES ($1, 'usr_anna'), ($1, 'usr_bert')", [TEAM_ID]);
    await pool.query("INSERT INTO user_permissions (user_id, team_id, permission_id) VALUES ('usr_anna', $1, 'exchange.documents.read'), ('usr_bert', $1, 'exchange.documents.read')", [TEAM_ID]);
  }, 60_000);
  beforeEach(async () => {
    await truncateDocumentData(pool);
    await pool.query("TRUNCATE notifications, notification_team_preferences CASCADE");
    emails.length = 0;
    alerts.length = 0;
    refused.clear();
  });
  afterAll(async () => {
    await pool?.end();
  });

  describe("a delivery that fails after the send", () => {
    it("is told once to each member who turned the topic on", async () => {
      await turnOn();
      const { id, number } = await sent([{ address: "0208:987654321" }]);
      await report(`${id}_0`, "failed");
      await report(`${id}_0`, "failed");
      await processNotificationDeliveries();
      expect(emails.map(({ subject, to }) => [to, subject])).toEqual([["anna@example.com", `Invoice ${number} to Staalbouw Lemmens was not delivered`]]);
      for (const text of ["Example SARL", "0208:987654321", "Recipient not found", `https://app.example.test/documents/${id}`]) {
        expect(emails[0]!.html).toContain(text);
      }
    });

    it("is not told to a member who turns the topic on later", async () => {
      const { id } = await sent([{}]);
      await report(`${id}_0`, "failed");
      await turnOn();
      await processNotificationDeliveries();
      expect(emails).toHaveLength(0);
    });

    it("is told once per document, and says when another delivery arrived", async () => {
      await turnOn();
      const { id, number } = await sent([
        { address: "a@example.com", channel: "email", status: "delivered" },
        { address: "b@example.com", channel: "email" },
        { address: "c@example.com", channel: "email" },
      ]);
      await report(`${id}_1`, "failed", "email");
      await report(`${id}_2`, "failed", "email");
      await processNotificationDeliveries();
      expect(subjects()).toEqual([`One delivery of Invoice ${number} failed`]);
      expect(emails[0]!.html).toContain("b@example.com");
      expect(emails[0]!.html).not.toContain("a@example.com");
    });

    it("is recorded together with the failure, or not at all", async () => {
      await turnOn();
      const { id } = await sent([{}]);
      await pool.query("ALTER TABLE notifications ADD CONSTRAINT refuse_writes CHECK (false) NOT VALID");
      try {
        await expect(report(`${id}_0`, "failed")).rejects.toThrow();
      } finally {
        await pool.query("ALTER TABLE notifications DROP CONSTRAINT refuse_writes");
      }
      expect((await pool.query("SELECT status FROM peppol_document_deliveries")).rows).toEqual([{ status: "pending" }]);
      await report(`${id}_0`, "failed");
      await processNotificationDeliveries();
      expect(emails).toHaveLength(1);
    });
  });

  describe("a Peppol failure with a fallback email", () => {
    it("is not told when the mail service accepts the fallback", async () => {
      await turnOn();
      const { id } = await sent([{}], { to: ["buyer@example.com"] });
      await report(`${id}_0`, "failed");
      await processNotificationDeliveries();
      expect(emails).toHaveLength(0);
    });

    it("is told when the mail service refuses the fallback", async () => {
      await turnOn();
      refused.add("buyer@example.com");
      const { id, number } = await sent([{}], { to: ["buyer@example.com"] });
      await report(`${id}_0`, "failed");
      await processNotificationDeliveries();
      expect(subjects()).toEqual([`Invoice ${number} to Staalbouw Lemmens was not delivered`]);
    });

    it("is told when the fallback bounces, or stays without an outcome", async () => {
      await turnOn();
      const bounced = await sent([{}], { to: ["buyer@example.com"] });
      const silent = await sent([{}], { to: ["buyer@example.com"] });
      await report(`${bounced.id}_0`, "failed");
      await report(`${silent.id}_0`, "failed");
      const { rows } = await pool.query("SELECT provider_transaction_id AS reference FROM peppol_document_deliveries WHERE transmitted_document_id = $1 AND channel = 'email'", [bounced.id]);
      await applyProviderDeliveryReport({
        channel: "email", eventId: null, eventType: null, failure: { category: "other", message: null, providerCode: null },
        payload: {}, provider: "postmark", providerTransactionId: rows[0].reference, status: "failed", useTestNetwork: false,
      });
      expect(await notifyUnknownOutcomes()).toBe(0);
      expect(await notifyUnknownOutcomes(new Date(Date.now() + 4.1 * HOUR_MS))).toBe(1);
      await processNotificationDeliveries();
      expect(subjects()).toEqual(["2 delivery problems"]);
      for (const text of [
        `Invoice ${bounced.number} to Staalbouw Lemmens was not delivered`,
        `No confirmation yet for Invoice ${silent.number}`,
      ]) {
        expect(emails[0]!.html).toContain(text);
      }
    });
  });

  describe("a delivery that is refused in the send itself", () => {
    const mailed = (address: string) => ({ emailMessages: [{ address, deliveryId: `dlv_${address}`, providerMessageId: `msg_${address}` }], emailRecipients: [address] });
    const peppolRefusal = { peppolFailure: { category: "recipient_not_found" as const, message: null, providerCode: null }, sentPeppol: false };

    it("is told when the email was sent anyway, not when it replaces Peppol", async () => {
      await turnOn();
      await record({ ...peppolRefusal, ...mailed("a@example.com"), emailReplacesPeppol: true });
      await processNotificationDeliveries();
      expect(emails).toHaveLength(0);
      await record({ ...peppolRefusal, ...mailed("b@example.com") });
      await processNotificationDeliveries();
      expect(emails).toHaveLength(1);
    });

    it("is told when one of the addresses is refused", async () => {
      await turnOn();
      await record({ emailFailures: [{ address: "c@example.com", deliveryId: "dlv_c", message: "Refused" }] });
      await processNotificationDeliveries();
      expect(emails).toHaveLength(1);
    });

    it("does not fail the send when it cannot be told", async () => {
      await turnOn();
      await pool.query("ALTER TABLE notifications ADD CONSTRAINT refuse_writes CHECK (false) NOT VALID");
      try {
        const { id } = await record({ emailFailures: [{ address: "d@example.com", deliveryId: "dlv_d", message: "Refused" }] });
        expect((await pool.query("SELECT id FROM peppol_transmitted_documents")).rows).toEqual([{ id }]);
      } finally {
        await pool.query("ALTER TABLE notifications DROP CONSTRAINT refuse_writes");
      }
      expect(alerts).toEqual(["Delivery Problem Notification Failed"]);
    });
  });

  describe("a burst", () => {
    it("gives one email with the newest few, and a link to the list of failed documents", async () => {
      await turnOn();
      const documents = [];
      for (let index = 0; index < 7; index += 1) documents.push(await sent([{}]));
      for (const { id } of documents) await report(`${id}_0`, "failed");
      await processNotificationDeliveries();
      expect(subjects()).toEqual(["7 deliveries failed"]);
      const { html } = emails[0]!;
      const isNamed = documents.map(({ number }) => html.includes(`Invoice ${number} to Staalbouw Lemmens was not delivered`));
      expect(isNamed).toEqual([false, false, true, true, true, true, true]);
      expect(html).toContain("2 more");
      expect(html).toContain("https://app.example.test/documents?view=failed");
    });

    it("of documents without an outcome links to the list of those", async () => {
      await turnOn();
      await sent([{ pendingHours: 5 }]);
      await sent([{ pendingHours: 5 }]);
      await notifyUnknownOutcomes();
      await processNotificationDeliveries();
      expect(subjects()).toEqual(["2 delivery outcomes unknown"]);
      expect(emails[0]!.html).toContain("https://app.example.test/documents?view=unknown");
    });
  });

  describe("a delivery without an outcome", () => {
    it("is told once after 4 hours, not before", async () => {
      await turnOn();
      await sent([{ pendingHours: 3.9 }]);
      const { number } = await sent([{ pendingHours: 4.1 }]);
      expect(await notifyUnknownOutcomes()).toBe(1);
      expect(await notifyUnknownOutcomes()).toBe(0);
      await processNotificationDeliveries();
      expect(subjects()).toEqual([`No confirmation yet for Invoice ${number}`]);
    });

    it("is not told when the document arrived another way, or to a member who turns the topic on later", async () => {
      await sent([{ pendingHours: 5 }]);
      await notifyUnknownOutcomes();
      await turnOn();
      await sent([{ pendingHours: 5 }, { channel: "email", status: "delivered" }]);
      expect(await notifyUnknownOutcomes()).toBe(0);
      await processNotificationDeliveries();
      expect(emails).toHaveLength(0);
    });

    it("is told again when it fails later", async () => {
      await turnOn();
      const { id, number } = await sent([{ pendingHours: 5 }]);
      await notifyUnknownOutcomes();
      await processNotificationDeliveries();
      await report(`${id}_0`, "failed");
      await endGroupInterval();
      await processNotificationDeliveries();
      expect(subjects()).toEqual([`No confirmation yet for Invoice ${number}`, `Invoice ${number} to Staalbouw Lemmens was not delivered`]);
    });

    it("is told once per member in a burst, also by two runs at the same time", async () => {
      await turnOn();
      await turnOn("usr_bert");
      await pool.query(
        `INSERT INTO peppol_transmitted_documents
           (id, team_id, company_id, direction, sender_id, doc_type_id, process_id, country_c1, access_point_provider, smp_provider, type, xml_location, attachments_location)
         SELECT 'burst_' || n, $1, $2, 'outgoing', '0225:1', 'd', 'p', 'FR', 'at-shared-ap-fr', 'at-shared-smp-fr', 'invoice', 'none', 'none' FROM generate_series(1, 250) n`,
        [TEAM_ID, COMPANY_ID]
      );
      await pool.query(
        `INSERT INTO peppol_document_deliveries (id, transmitted_document_id, team_id, company_id, channel, address, status, status_changed_at)
         SELECT 'dlv_' || id, id, team_id, company_id, 'peppol', '0208:1', 'pending', now() - interval '5 hours' FROM peppol_transmitted_documents`
      );
      const totals = await Promise.all([notifyUnknownOutcomes(), notifyUnknownOutcomes()]);
      expect(totals[0] + totals[1]).toBe(250);
      expect((await pool.query("SELECT count(*)::int AS count FROM notifications")).rows).toEqual([{ count: 500 }]);
    });
  });
});
