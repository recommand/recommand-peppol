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

let pool: Pool;
let getDocumentStats: typeof import("../../data/document-stats").getDocumentStats;

const OTHER_COMPANY_ID = "cmp_db_test_other";

describe.skipIf(!testDatabaseUrl)("document stats against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    getDocumentStats = (await import("../../data/document-stats")).getDocumentStats;
    await seedTeamAndCompany(pool);
    await pool.query(
      `INSERT INTO peppol_companies (id, team_id, name, address, postal_code, city, country)
       VALUES ($1, $2, 'Other company', '1 Straat', '1000', 'Brussel', 'BE')`,
      [OTHER_COMPANY_ID, TEAM_ID]
    );
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  it("counts documents per period, direction, delivery status and day", async () => {
    await truncateDocumentData(pool);
    const at = (iso: string) => new Date(iso);

    // In the period.
    await seedDocument(pool, { id: "sent_delivered", createdAt: at("2026-10-01T09:00:00Z") });
    await seedDelivery(pool, { id: "d1", documentId: "sent_delivered", status: "delivered" });
    await seedDelivery(pool, { id: "d2", documentId: "sent_delivered", channel: "email", address: "a@example.com", status: "failed" });
    await seedDocument(pool, { id: "sent_failed", createdAt: at("2026-10-01T10:00:00Z") });
    await seedDelivery(pool, { id: "d3", documentId: "sent_failed", status: "failed" });
    await seedDocument(pool, { id: "sent_pending", createdAt: at("2026-10-02T10:00:00Z") });
    await seedDelivery(pool, { id: "d4", documentId: "sent_pending", status: "pending" });
    await seedDocument(pool, { id: "sent_without_deliveries", createdAt: at("2026-10-02T11:00:00Z") });
    // 23:30 UTC on 2 October is 3 October in Brussels.
    await seedDocument(pool, { id: "received_late", direction: "incoming", createdAt: at("2026-10-02T23:30:00Z") });
    // Before the period, in the previous one.
    await seedDocument(pool, { id: "previous_sent", createdAt: at("2026-09-29T12:00:00Z") });
    await seedDocument(pool, { id: "previous_received", direction: "incoming", createdAt: at("2026-09-28T12:00:00Z") });
    // Outside both periods.
    await seedDocument(pool, { id: "too_old", createdAt: at("2026-09-20T12:00:00Z") });
    await seedDocument(pool, { id: "too_new", createdAt: at("2026-10-05T00:00:00Z") });

    const period = { from: at("2026-10-01T00:00:00Z"), to: at("2026-10-04T00:00:00Z") };
    const utc = await getDocumentStats(TEAM_ID, { ...period, timeZone: "UTC" });

    expect(utc.sent).toBe(4);
    expect(utc.received).toBe(1);
    expect(utc.previous).toEqual({ sent: 1, received: 1 });
    // A document with one delivered and one failed delivery counts once, as delivered.
    expect(utc.deliveryStatus).toEqual({ delivered: 1, failed: 1, pending: 1, none: 1 });
    expect(utc.days).toEqual([
      { date: "2026-10-01", sent: 2, received: 0, failed: 1 },
      { date: "2026-10-02", sent: 2, received: 1, failed: 0 },
      { date: "2026-10-03", sent: 0, received: 0, failed: 0 },
    ]);

    const brussels = await getDocumentStats(TEAM_ID, { ...period, timeZone: "Europe/Brussels" });
    expect(brussels.days.find((day) => day.date === "2026-10-03")?.received).toBe(1);
    expect(brussels.days.find((day) => day.date === "2026-10-02")?.received).toBe(0);
  });

  it("counts only the companies asked for, and only the team's own documents", async () => {
    await truncateDocumentData(pool);
    await seedDocument(pool, { id: "ours", createdAt: new Date("2026-10-01T09:00:00Z") });
    await seedDocument(pool, { id: "other_company", createdAt: new Date("2026-10-01T09:00:00Z") });
    await pool.query(`UPDATE peppol_transmitted_documents SET company_id = $1 WHERE id = 'other_company'`, [
      OTHER_COMPANY_ID,
    ]);

    const period = {
      from: new Date("2026-10-01T00:00:00Z"),
      to: new Date("2026-10-02T00:00:00Z"),
      timeZone: "UTC",
    };
    expect((await getDocumentStats(TEAM_ID, period)).sent).toBe(2);
    expect((await getDocumentStats(TEAM_ID, { ...period, companyIds: [COMPANY_ID] })).sent).toBe(1);
    expect((await getDocumentStats("team_someone_else", period)).sent).toBe(0);
  });
});
