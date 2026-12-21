import { afterAll, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import {
  COMPANY_ID,
  TEAM_ID,
  connectTestDatabase,
  seedTeamAndCompany,
  testDatabaseUrl,
  truncateDocumentData,
} from "./harness";

// A received document, its event and its usage are recorded in one transaction. A
// receipt that fails halfway leaves nothing behind, so the provider's retry receives
// the document from the start instead of finding it stored without its event or
// usage. Asserted against a real PostgreSQL, because what a rollback takes with it is
// a property of the database.

let pool: Pool;
let receivingPipeline: typeof import("../../utils/pipelines/receiving").receivingPipeline;
const spies: { mockRestore: () => void }[] = [];

const input = {
  senderId: "iso6523-actorid-upis::0225:111111111",
  receiverId: "iso6523-actorid-upis::0225:222222222",
  docTypeId: "doc",
  processId: "process",
  countryC1: "FR",
  body: "<Invoice />",
  useTestNetwork: false,
  apTransactionId: "tx-receive",
};

async function receivedRows() {
  const documents = await pool.query(
    `SELECT id FROM peppol_transmitted_documents WHERE ap_transaction_id = 'tx-receive'`
  );
  const events = await pool.query(
    `SELECT id FROM rule_action_deliveries WHERE event_type = 'peppol.document.received.v1'`
  );
  const usage = await pool.query(`SELECT id FROM peppol_transfer_events WHERE direction = 'incoming'`);
  return { documents: documents.rows.length, events: events.rows.length, usage: usage.rows.length };
}

describe.skipIf(!testDatabaseUrl)("receiving a document against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    mock.module("@peppol/utils/system-notifications/telegram", () => ({ sendSystemAlert: () => {} }));
    (await import("../../lib/event-types")).registerPeppolEventTypes();

    const companies = await import("@peppol/data/companies");
    const preparing = await import("@peppol/utils/pipelines/receiving/prepare-document");
    const validation = await import("@peppol/data/validation/client");
    const suppliers = await import("@peppol/data/suppliers");
    const notifications = await import("@peppol/data/send-document-notifications");
    const entitlements = await import("@peppol/lib/entitlements");
    entitlements.registerEntitlementResolver(async () => ({ allowed: true }));
    spies.push(
      spyOn(companies, "getCompanyByPeppolId").mockResolvedValue({
        id: COMPANY_ID,
        teamId: TEAM_ID,
        name: "Example SARL",
        accessPointProvider: "at-shared-ap-fr",
        smpProvider: "at-shared-smp-fr",
      } as never),
      spyOn(preparing, "prepareIncomingDocument").mockResolvedValue({
        type: "invoice",
        probableType: "invoice",
        parsedDocument: { seller: { vatNumber: null } },
        xmlDocument: "<Invoice />",
        documentType: null,
        originalPayload: null,
      } as never),
      spyOn(validation, "validateXmlDocument").mockResolvedValue({ result: "valid", errors: [] } as never),
      spyOn(suppliers, "findSupplierByVatAndPeppolId").mockResolvedValue(null as never),
      spyOn(notifications, "sendIncomingDocumentNotifications").mockResolvedValue([]),
    );
    ({ receivingPipeline } = await import("../../utils/pipelines/receiving"));

    await seedTeamAndCompany(pool);
    await pool.query(
      `INSERT INTO rules (id, team_id, name, enabled, event_type, condition, actions, schema_version)
       VALUES ('rule_received', $1, 'Received', true, 'peppol.document.received.v1', null, $2, 1)
       ON CONFLICT (id) DO NOTHING`,
      [TEAM_ID, JSON.stringify([{ type: "webhook", version: 1, config: { url: "https://example.com/hook" } }])]
    );
  }, 60_000);

  afterAll(async () => {
    for (const spy of spies) spy.mockRestore();
    (await import("@peppol/lib/entitlements")).clearEntitlementResolver();
    await pool?.end();
  });

  beforeEach(async () => {
    await truncateDocumentData(pool);
  });

  it("stores the document, its event and its usage together", async () => {
    await receivingPipeline(input);

    expect(await receivedRows()).toEqual({ documents: 1, events: 1, usage: 1 });
  });

  it("leaves nothing behind when recording the usage fails, so a retry receives it again", async () => {
    // The usage insert is the last write of the receipt. Making it fail in the
    // database needs no seam in the code and is the failure the guarantee is about.
    await pool.query(`
      CREATE FUNCTION refuse_usage_write() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'usage storage unavailable'; END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER refuse_usage_write BEFORE INSERT ON peppol_transfer_events
        FOR EACH ROW EXECUTE FUNCTION refuse_usage_write();
    `);

    try {
      const failure = await receivingPipeline(input).then(() => null, (error: Error) => error);
      expect(failure).not.toBeNull();
      expect(await receivedRows()).toEqual({ documents: 0, events: 0, usage: 0 });
    } finally {
      await pool.query("DROP TRIGGER refuse_usage_write ON peppol_transfer_events; DROP FUNCTION refuse_usage_write()");
    }

    // The provider retries; with the storage back the document is received in full.
    await receivingPipeline(input);
    expect(await receivedRows()).toEqual({ documents: 1, events: 1, usage: 1 });
  });
});
