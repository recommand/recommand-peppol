import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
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

// The counts the documents view and the overview show stop at a cap, because an
// exact count of a large team's documents takes seconds. Below the cap a count is
// exact; past it, it says only that more match.

let pool: Pool;
let transmittedDocuments: typeof import("../../data/transmitted-documents");

/** Many plain documents at once, faster than seeding them one by one. */
async function seedManyDocuments(count: number, direction: "incoming" | "outgoing" = "outgoing") {
  await pool.query(
    `INSERT INTO peppol_transmitted_documents
       (id, team_id, company_id, direction, sender_id, receiver_id, doc_type_id, process_id, country_c1,
        smp_provider, type, xml_location, attachments_location, created_at)
     SELECT 'doc_many_' || $4 || '_' || n, $1, $2, $3::peppol_transfer_event_direction, '0225:123456789', '0208:987654321',
            'doc-type', 'process', 'FR', 'at-shared-smp-fr', 'invoice', 'none', 'none',
            timestamptz '2026-03-01T10:00:00Z' - n * interval '1 second'
     FROM generate_series(1, $5::int) AS n`,
    [TEAM_ID, COMPANY_ID, direction, direction, count]
  );
}

describe.skipIf(!testDatabaseUrl)("capped document counts against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    mock.module("@peppol/utils/system-notifications/telegram", () => ({ sendSystemAlert: () => {} }));
    transmittedDocuments = await import("../../data/transmitted-documents");
    await seedTeamAndCompany(pool);
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  it("counts exactly below the cap, with the list's filters", async () => {
    await truncateDocumentData(pool);
    await seedDocument(pool, { id: "doc_sent" });
    await seedDocument(pool, { id: "doc_failed" });
    await seedDocument(pool, { id: "doc_received", direction: "incoming" });
    await seedDelivery(pool, { id: "dlv_failed", documentId: "doc_failed", status: "failed" });

    const { countTransmittedDocuments } = transmittedDocuments;
    expect(await countTransmittedDocuments(TEAM_ID)).toEqual({ count: 3, isCapped: false });
    expect(await countTransmittedDocuments(TEAM_ID, { direction: "outgoing" })).toEqual({ count: 2, isCapped: false });
    expect(await countTransmittedDocuments(TEAM_ID, { deliveryFailed: true })).toEqual({ count: 1, isCapped: false });
    expect(await countTransmittedDocuments(TEAM_ID, { companyId: ["cmp_other"] })).toEqual({ count: 0, isCapped: false });
    expect(await countTransmittedDocuments(TEAM_ID, { labelId: ["lbl_of_no_one"] })).toEqual({ count: 0, isCapped: false });
  });

  it("counts the cap exactly, and says that more match past it", async () => {
    await truncateDocumentData(pool);
    const { countTransmittedDocuments, getTransmittedDocumentsFeed, DOCUMENT_COUNT_CAP } = transmittedDocuments;
    await seedManyDocuments(DOCUMENT_COUNT_CAP);
    await seedManyDocuments(1, "incoming");

    expect(await countTransmittedDocuments(TEAM_ID, { direction: "outgoing" })).toEqual({
      count: DOCUMENT_COUNT_CAP,
      isCapped: false,
    });
    expect(await countTransmittedDocuments(TEAM_ID)).toEqual({ count: DOCUMENT_COUNT_CAP, isCapped: true });

    const feed = await getTransmittedDocumentsFeed(TEAM_ID, { limit: 1, excludeAttachments: true });
    expect(feed.total).toBe(DOCUMENT_COUNT_CAP);
    expect(feed.isTotalCapped).toBe(true);
  }, 60_000);

  it("leaves the feed's total out when asked to, and after the first batch", async () => {
    await truncateDocumentData(pool);
    await seedDocument(pool, { id: "doc_one", createdAt: new Date("2026-03-01T10:00:00Z") });
    await seedDocument(pool, { id: "doc_two", createdAt: new Date("2026-03-01T11:00:00Z") });

    const { getTransmittedDocumentsFeed } = transmittedDocuments;
    const withoutTotal = await getTransmittedDocumentsFeed(TEAM_ID, { limit: 1, includeTotal: false });
    expect(withoutTotal.documents.map((document) => document.id)).toEqual(["doc_two"]);
    expect(withoutTotal.total).toBeNull();
    expect(withoutTotal.isTotalCapped).toBe(false);

    const first = await getTransmittedDocumentsFeed(TEAM_ID, { limit: 1 });
    expect(first.total).toBe(2);
    expect(first.isTotalCapped).toBe(false);

    const second = await getTransmittedDocumentsFeed(TEAM_ID, { limit: 1, cursor: first.nextCursor ?? undefined });
    expect(second.documents.map((document) => document.id)).toEqual(["doc_one"]);
    expect(second.total).toBeNull();
  });
});
