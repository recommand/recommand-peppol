import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { COMPANY_ID, TEAM_ID, connectTestDatabase, seedTeamAndCompany, testDatabaseUrl } from "./harness";

// The top bar search asks for the documents a search names exactly (ID,
// number or sender or receiver Peppol ID) first, and for only those when the
// search is too short to match anywhere in a document's text.

let pool: Pool;
let getTransmittedDocuments: typeof import("../../data/transmitted-documents").getTransmittedDocuments;

async function seed(id: string, number: string, senderId: string, receiverId: string, hoursAgo: number) {
  await pool.query(
    `INSERT INTO peppol_transmitted_documents
       (id, team_id, company_id, direction, sender_id, receiver_id, doc_type_id, process_id, country_c1, type,
        document_number, search_text, created_at)
     VALUES ($1, $2, $3, 'outgoing', $4, $5, 'urn:doc', 'urn:process', 'BE', 'invoice', $6, $7,
             now() - ($8 || ' hours')::interval)`,
    [id, TEAM_ID, COMPANY_ID, senderId, receiverId, number, [id, senderId, receiverId, number].join(" ").toLowerCase(), hoursAgo]
  );
}

async function ids(search: string, options: { searchMatch?: "contains" | "exact"; rankExactMatches?: boolean } = {}) {
  const { documents } = await getTransmittedDocuments(TEAM_ID, { search, limit: 10, ...options });
  return documents.map((document) => document.id);
}

describe.skipIf(!testDatabaseUrl)("document search modes against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    ({ getTransmittedDocuments } = await import("../../data/transmitted-documents"));
    await seedTeamAndCompany(pool);
    await seed("doc_newest", "INV-42-B", "0208:0456123987", "9925:be0478221903", 1);
    await seed("doc_exact", "INV-42", "0208:0456123987", "9925:be0478221903", 5);
    await seed("doc_short", "42", "0208:0456123987", "0208:0999888777", 9);
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  it("lists every match newest first by default", async () => {
    expect(await ids("inv-42")).toEqual(["doc_newest", "doc_exact"]);
  });

  it("puts a document whose number is the search first when asked", async () => {
    expect(await ids("inv-42", { rankExactMatches: true })).toEqual(["doc_exact", "doc_newest"]);
  });

  it("finds only exact numbers, IDs and Peppol IDs in exact mode", async () => {
    expect(await ids("42", { searchMatch: "exact" })).toEqual(["doc_short"]);
    expect(await ids("doc_exact", { searchMatch: "exact" })).toEqual(["doc_exact"]);
    expect(await ids("0208:0999888777", { searchMatch: "exact" })).toEqual(["doc_short"]);
    expect(await ids("4", { searchMatch: "exact" })).toEqual([]);
  });
});
