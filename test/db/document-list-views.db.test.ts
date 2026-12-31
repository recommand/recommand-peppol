import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import {
  type SeedDocument,
  TEAM_ID,
  connectTestDatabase,
  seedDelivery,
  seedDocument,
  seedTeamAndCompany,
  testDatabaseUrl,
  truncateDocumentData,
} from "./harness";

// The documents view's tabs and its sortable columns, which the server works out
// so they hold across pages. Each tab has to return the documents whose row shows
// that status; `getDocumentStatus` is the row's side of the same rule.

let pool: Pool;
let getTransmittedDocuments: typeof import("../../data/transmitted-documents").getTransmittedDocuments;
let getTransmittedDocumentsFeed: typeof import("../../data/transmitted-documents").getTransmittedDocumentsFeed;
let InvalidDocumentCursorError: typeof import("../../data/transmitted-documents").InvalidDocumentCursorError;
let TRANSMITTED_DOCUMENT_SORTS: typeof import("../../data/transmitted-documents").TRANSMITTED_DOCUMENT_SORTS;
let withDocumentDeliveries: typeof import("../../data/deliveries").withDocumentDeliveries;
let getDocumentStatus: typeof import("../../lib/client/document-status").getDocumentStatus;

const HOUR = 60 * 60 * 1000;

async function documentIds(options: Parameters<typeof getTransmittedDocuments>[1]) {
  const { documents } = await getTransmittedDocuments(TEAM_ID, { limit: 50, ...options });
  return documents.map((document) => document.id);
}

describe.skipIf(!testDatabaseUrl)("the documents view's tabs and order against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    mock.module("@peppol/utils/system-notifications/telegram", () => ({ sendSystemAlert: () => {} }));
    const transmittedDocumentsModule = await import("../../data/transmitted-documents");
    getTransmittedDocuments = transmittedDocumentsModule.getTransmittedDocuments;
    getTransmittedDocumentsFeed = transmittedDocumentsModule.getTransmittedDocumentsFeed;
    InvalidDocumentCursorError = transmittedDocumentsModule.InvalidDocumentCursorError;
    TRANSMITTED_DOCUMENT_SORTS = transmittedDocumentsModule.TRANSMITTED_DOCUMENT_SORTS;
    withDocumentDeliveries = (await import("../../data/deliveries")).withDocumentDeliveries;
    getDocumentStatus = (await import("../../lib/client/document-status")).getDocumentStatus;
    await seedTeamAndCompany(pool, { useTestNetwork: true });
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  it("puts each outgoing document under the tab its status names", async () => {
    await truncateDocumentData(pool);
    const now = Date.now();
    const seed = async (
      id: string,
      statuses: ("pending" | "delivered" | "failed")[],
      document: Partial<SeedDocument> = {}
    ) => {
      const createdAt = document.createdAt ?? new Date(now - 5 * HOUR);
      await seedDocument(pool, { id, ...document, createdAt });
      // Delivered when the document was sent, as a send records them.
      for (const [index, status] of statuses.entries()) {
        await seedDelivery(pool, { id: `dlv_${id}_${index}`, documentId: id, status, createdAt });
      }
    };
    await seed("delivered", ["delivered"]);
    await seed("delivered_and_failed", ["delivered", "failed"]);
    await seed("failed", ["failed"]);
    await seed("pending_old", ["pending"]);
    await seed("pending_new", ["pending"], { createdAt: new Date(now - HOUR) });
    // Unknown once, but retried an hour ago: sending again, under that tab and status alike.
    await seed("pending_retried", ["pending"]);
    await seedDelivery(pool, { id: "dlv_pending_retried_retry", documentId: "pending_retried", status: "pending", createdAt: new Date(now - HOUR) });
    await seed("sent_before_tracking", []);
    await seed("emailed_before_tracking", [], { sentOverPeppol: false, sentOverEmail: true });
    await seed("never_sent", [], { sentOverPeppol: false, sentOverEmail: false });
    await seed("incoming", [], { direction: "incoming" });

    expect((await documentIds({ outcome: "delivered" })).sort()).toEqual([
      "delivered",
      "emailed_before_tracking",
      "sent_before_tracking",
    ]);
    expect(await documentIds({ outcome: "unknown" })).toEqual(["pending_old"]);
    expect(await documentIds({ outcome: "notSent" })).toEqual(["never_sent"]);

    const { documents } = await getTransmittedDocuments(TEAM_ID, { limit: 50 });
    const statuses = Object.fromEntries(
      (await withDocumentDeliveries(documents)).map((document) => [document.id, getDocumentStatus(document, now)])
    );
    expect(statuses).toEqual({
      delivered: "delivered",
      delivered_and_failed: "failed",
      failed: "failed",
      pending_old: "unknown",
      pending_new: "sending",
      pending_retried: "sending",
      sent_before_tracking: "delivered",
      emailed_before_tracking: "delivered",
      never_sent: "notSent",
      incoming: "received",
    });
  });

  it("filters on the validation result", async () => {
    await truncateDocumentData(pool);
    for (const result of ["valid", "invalid", "not_supported", "error"]) {
      await seedDocument(pool, { id: result });
      await pool.query(`UPDATE peppol_transmitted_documents SET validation = $2 WHERE id = $1`, [
        result,
        JSON.stringify({ result, errors: [] }),
      ]);
    }
    await seedDocument(pool, { id: "never_validated" });

    expect(await documentIds({ validation: "invalid" })).toEqual(["invalid"]);
    expect(await documentIds({ validation: "not_supported" })).toEqual(["not_supported"]);
    expect(await documentIds({ validation: "error" })).toEqual(["error"]);
  });

  it("sorts on number, counterparty, amount and time, with missing values last", async () => {
    await truncateDocumentData(pool);
    const rows = [
      // id, direction, number, sender, receiver, payable, created
      ["a", "outgoing", "INV-2", "Us", "beta", "100.50", "2026-03-01T10:00:00Z"],
      ["b", "incoming", "inv-10", "Alpha", "Us", "20", "2026-03-02T10:00:00Z"],
      ["c", "outgoing", null, "Us", "Gamma", null, "2026-03-03T10:00:00Z"],
      ["d", "outgoing", "INV-1", "Us", null, "not a number", "2026-03-04T10:00:00Z"],
    ] as const;
    for (const [id, direction, number, sender, receiver, payable, created] of rows) {
      await seedDocument(pool, { id, direction, createdAt: new Date(created) });
      await pool.query(
        `UPDATE peppol_transmitted_documents
            SET document_number = $2, sender_name = $3, receiver_name = $4, parsed = $5
          WHERE id = $1`,
        [id, number, sender, receiver, JSON.stringify(payable === null ? {} : { totals: { payableAmount: payable } })]
      );
    }

    expect(await documentIds({})).toEqual(["d", "c", "b", "a"]);
    expect(await documentIds({ sort: "createdAt" })).toEqual(["a", "b", "c", "d"]);
    expect(await documentIds({ sort: "number" })).toEqual(["d", "b", "a", "c"]);
    expect(await documentIds({ sort: "-number" })).toEqual(["a", "b", "d", "c"]);
    // The other party: the receiver of what was sent, the sender of what came in.
    expect(await documentIds({ sort: "counterparty" })).toEqual(["b", "a", "c", "d"]);
    expect(await documentIds({ sort: "amount" })).toEqual(["b", "a", "d", "c"]);
    expect(await documentIds({ sort: "-amount" })).toEqual(["a", "b", "d", "c"]);
  });

  it("cursor-paginates identically across every sort order, including ties, nulls and microseconds", async () => {
    await truncateDocumentData(pool);
    const rows = [
      // id, direction, number, sender, receiver, payable, createdAtSql
      ["d1", "outgoing", "INV-2", "Us", "beta", "100.00", "2026-03-01T10:00:00.123456Z"],
      ["d2", "incoming", "inv-2", "Beta", "Us", "100", "2026-03-01T10:00:00.123456Z"],
      ["d3", "outgoing", "INV-1", "Us", "alpha", "20.5", "2026-03-01T10:00:00.123457Z"],
      ["d4", "outgoing", null, "Us", "Gamma", null, "2026-03-02T10:00:00.000001Z"],
      ["d5", "outgoing", null, "Us", null, "not-numeric", "2026-03-02T10:00:00.000002Z"],
      ["d6", "incoming", "INV-3", null, "Us", "250.25", "2026-03-03T10:00:00.500000Z"],
    ] as const;

    for (const [id, direction, number, sender, receiver, payable, createdAtSql] of rows) {
      await seedDocument(pool, { id, direction });
      await pool.query(
        `UPDATE peppol_transmitted_documents
            SET document_number = $2,
                sender_name = $3,
                receiver_name = $4,
                parsed = $5,
                created_at = $6::timestamptz
          WHERE id = $1`,
        [
          id,
          number,
          sender,
          receiver,
          JSON.stringify(payable === null ? {} : { totals: { payableAmount: payable } }),
          createdAtSql,
        ]
      );
    }

    for (const sort of TRANSMITTED_DOCUMENT_SORTS) {
      const expected = await documentIds({ sort });
      const collected: string[] = [];
      let cursor: string | undefined;
      let pages = 0;

      while (true) {
        const page = await getTransmittedDocumentsFeed(TEAM_ID, { sort, limit: 2, cursor });
        if (pages === 0) {
          expect(page.total).toBe(rows.length);
        } else {
          expect(page.total).toBeNull();
        }
        collected.push(...page.documents.map((d) => d.id));
        pages += 1;
        if (!page.hasMore) {
          expect(page.nextCursor).toBeNull();
          break;
        }
        expect(page.nextCursor).not.toBeNull();
        cursor = page.nextCursor!;
      }

      expect(collected).toEqual(expected);
      expect(new Set(collected).size).toBe(rows.length);
    }
  });

  it("produces no duplicates when new documents arrive and skips nothing when the cursor row is deleted", async () => {
    await truncateDocumentData(pool);
    for (let i = 1; i <= 5; i++) {
      await seedDocument(pool, {
        id: `doc_${i}`,
        createdAt: new Date(`2026-03-0${i}T10:00:00Z`),
      });
    }

    const first = await getTransmittedDocumentsFeed(TEAM_ID, { sort: "-createdAt", limit: 2 });
    expect(first.documents.map((d) => d.id)).toEqual(["doc_5", "doc_4"]);
    expect(first.hasMore).toBe(true);
    expect(first.total).toBe(5);

    // Two brand-new documents arrive at the top while scrolling.
    await seedDocument(pool, { id: "doc_6", createdAt: new Date("2026-03-06T10:00:00Z") });
    await seedDocument(pool, { id: "doc_7", createdAt: new Date("2026-03-07T10:00:00Z") });

    // The exact anchor row of the cursor (`doc_4`) is deleted before the next batch is requested.
    await pool.query(`DELETE FROM peppol_transmitted_documents WHERE id = 'doc_4'`);

    const second = await getTransmittedDocumentsFeed(TEAM_ID, {
      sort: "-createdAt",
      limit: 2,
      cursor: first.nextCursor!,
    });
    expect(second.documents.map((d) => d.id)).toEqual(["doc_3", "doc_2"]);
    expect(second.hasMore).toBe(true);
    expect(second.total).toBeNull();

    const third = await getTransmittedDocumentsFeed(TEAM_ID, {
      sort: "-createdAt",
      limit: 2,
      cursor: second.nextCursor!,
    });
    expect(third.documents.map((d) => d.id)).toEqual(["doc_1"]);
    expect(third.hasMore).toBe(false);
    expect(third.nextCursor).toBeNull();

    await expect(
      getTransmittedDocumentsFeed(TEAM_ID, {
        sort: "amount",
        limit: 2,
        cursor: first.nextCursor!,
      })
    ).rejects.toThrow(InvalidDocumentCursorError);
  });
});
