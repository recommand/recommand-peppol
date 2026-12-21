import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { COMPANY_ID, TEAM_ID, connectTestDatabase, seedTeamAndCompany, testDatabaseUrl } from "./harness";

// Exercise the complete deletion path, including the choice of participant.
// Only the provider's HTTP boundary is replaced.
let pool: Pool;
let deleteCompany: typeof import("../../data/companies").deleteCompany;
const deleted: string[] = [];
const participant = {
  id: "p1", participantIdentifier: "0225:732829320", participantClass: "OWN",
  environment: "PROD", smpRef: "smp", apRef: "ap",
};
let participants: typeof participant[] = [];
let failUnregister = false;
let incomplete = false;
let testNetwork = false;
let lookups = 0;
let searchReturnsExternal = false;

async function companyExists() {
  const { rows } = await pool.query("SELECT id FROM peppol_companies WHERE id = $1", [COMPANY_ID]);
  return rows.length === 1;
}

async function makeSendOnly() {
  await pool.query("UPDATE peppol_companies SET is_smp_recipient = false, is_verified = true WHERE id = $1", [COMPANY_ID]);
  participants = [{ ...participant, participantClass: "EXTERNAL" }];
}

async function addOtherHolder(recipient: boolean) {
  await pool.query(`INSERT INTO peppol_companies (id, team_id, name, address, postal_code, city, country,
      access_point_provider, smp_provider, is_smp_recipient, is_verified)
      VALUES ('other', $1, 'Other SARL', '1 Rue', '75001', 'Paris', 'FR', 'at-shared-ap-fr', 'at-shared-smp-fr', $2, false)`,
    [TEAM_ID, recipient]);
  await pool.query("INSERT INTO peppol_company_identifiers (id, company_id, scheme, identifier) VALUES ('other_id', 'other', '0225', '732829320')");
}

describe.skipIf(!testDatabaseUrl)("deleting a company against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    (await import("../../lib/event-types")).registerPeppolEventTypes();
    mock.module("@peppol/utils/system-notifications/telegram", () => ({ sendSystemAlert: () => {} }));
    const client = await import("../../data/at/client");
    mock.module("@peppol/data/at/client", () => ({
      ...client,
      getArratechConfig: () => ({ orgId: "org", smpRef: "smp", apRef: "ap" }),
      fetchArratech: async (path: string, options: RequestInit & { useTestNetwork: boolean }) => {
        expect(options.useTestNetwork).toBe(testNetwork);
        const url = new URL(path, "https://example.test");
        expect(url.pathname).toBe("/orgs/org/participants");
        lookups++;
        expect(url.searchParams.getAll("filter")).toContain(testNetwork ? "environment:eq:TEST" : "environment:eq:PROD");
        if (incomplete) return Response.json({ items: [], pagination: { hasMore: true } });
        if (url.searchParams.get("lastEvaluatedKey") === "next") return Response.json({ items: participants });
        return Response.json({ items: [], pagination: { hasMore: true, lastEvaluatedKey: "next" } });
      },
      fetchArratechJson: async (path: string, options: RequestInit & { useTestNetwork: boolean }) => {
        expect(options.useTestNetwork).toBe(testNetwork);
        if (path === "/orgs/org/participants/batch-delete" && options.method === "POST") {
          if (failUnregister) throw new Error("platform unavailable");
          deleted.push(...JSON.parse(String(options.body)).ids);
          return {};
        }
        const url = new URL(path, "https://example.test");
        expect(url.pathname).toBe("/orgs/org/participants");
        lookups++;
        // Search is unreliable for EXTERNAL participants. The sending path must list them.
        if (participants.some(p => p.participantClass === "EXTERNAL") && !searchReturnsExternal) return { items: [] };
        return { items: participants };
      },
    }));
    ({ deleteCompany } = await import("../../data/companies"));
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    deleted.length = 0;
    failUnregister = false;
    incomplete = false;
    testNetwork = false;
    lookups = 0;
    searchReturnsExternal = false;
    participants = [participant];
    await pool.query("TRUNCATE peppol_companies CASCADE");
    await seedTeamAndCompany(pool);
    await pool.query("UPDATE peppol_team_extensions SET verification_requirements = 'strict', is_playground = false, use_test_network = false WHERE id = $1", [TEAM_ID]);
    await pool.query("UPDATE peppol_companies SET is_verified = false, is_smp_recipient = true WHERE id = $1", [COMPANY_ID]);
    await pool.query("INSERT INTO peppol_company_identifiers (id, company_id, scheme, identifier) VALUES ('cid', $1, '0225', '732829320')", [COMPANY_ID]);
  });

  const remove = () => deleteCompany({ teamId: TEAM_ID, companyId: COMPANY_ID });

  it("removes the participant of an unverified company before the company", async () => {
    await remove();
    expect(deleted).toEqual(["p1"]);
    expect(await companyExists()).toBe(false);
  });

  it("finds the external participant of a send-only company even when search misses it", async () => {
    await makeSendOnly();
    await remove();
    expect(deleted).toEqual(["p1"]);
    expect(await companyExists()).toBe(false);
  });

  it("deletes a verified receiver with just one database connection", async () => {
    await pool.query("UPDATE peppol_companies SET is_verified = true WHERE id = $1", [COMPANY_ID]);
    const max = pool.options.max;
    pool.options.max = 1;
    try {
      await remove();
      expect(deleted).toEqual(["p1"]);
      expect(await companyExists()).toBe(false);
    } finally {
      pool.options.max = max;
    }
  });

  it("removes a shared participant exactly once when both senders are deleted together", async () => {
    await makeSendOnly();
    await addOtherHolder(false);
    await Promise.all([remove(), deleteCompany({ teamId: TEAM_ID, companyId: "other" })]);
    expect(deleted).toEqual(["p1"]);
    expect((await pool.query("SELECT id FROM peppol_companies")).rows).toEqual([]);
  });

  it("keeps a participant another send-only company shares", async () => {
    await makeSendOnly();
    await addOtherHolder(false);
    await remove();
    expect(deleted).toEqual([]);
    expect(await companyExists()).toBe(false);
  });

  it("rejects a conflicting switch to receiving and leaves the pending registration intact", async () => {
    await addOtherHolder(true);
    await pool.query("UPDATE peppol_companies SET is_smp_recipient = false WHERE id = $1", [COMPANY_ID]);
    const { updateCompany } = await import("../../data/companies");
    await expect(updateCompany({ id: COMPANY_ID, teamId: TEAM_ID, isSmpRecipient: true }))
      .rejects.toThrow("already registered as recipient");
    await remove();
    expect(deleted).toEqual([]);
    expect(await companyExists()).toBe(false);
  });

  it("keeps a pending participant if another unverified receiver already holds the address", async () => {
    await addOtherHolder(true);
    await remove();
    expect(deleted).toEqual([]);
    expect(lookups).toBe(0);
    expect(await companyExists()).toBe(false);
  });

  it("removes the participant once when two unverified receivers sharing it are deleted together", async () => {
    await addOtherHolder(true);
    await Promise.all([remove(), deleteCompany({ teamId: TEAM_ID, companyId: "other" })]);
    expect(deleted).toEqual(["p1"]);
  });

  it("keeps a receiving participant while its holder is still undergoing verification", async () => {
    await makeSendOnly();
    participants = [participant];
    await addOtherHolder(true);
    await remove();
    expect(deleted).toEqual([]);
  });

  it("does not remove a receiving participant for a send-only company", async () => {
    await makeSendOnly();
    participants = [participant];
    await remove();
    expect(deleted).toEqual([]);
  });

  it("leaves an external participant alone when deleting a receiving company", async () => {
    searchReturnsExternal = true;
    participants = [{ ...participant, participantClass: "EXTERNAL" }];
    await remove();
    expect(deleted).toEqual([]);
  });

  it("only removes the participant for this network, SMP and access point", async () => {
    await makeSendOnly();
    const [external] = participants;
    participants.push(
      { ...external, id: "test", environment: "TEST" },
      { ...external, id: "other-ap", apRef: "another" },
      { ...external, id: "other-smp", smpRef: "another" },
    );
    await remove();
    expect(deleted).toEqual(["p1"]);
  });

  it("stops before deleting anything when the external participant is ambiguous", async () => {
    await makeSendOnly();
    participants.push({ ...participants[0], id: "duplicate" });
    await expect(remove()).rejects.toThrow("several participants");
    expect(deleted).toEqual([]);
    expect(await companyExists()).toBe(true);
  });

  it("allows deletion when no participant exists", async () => {
    await makeSendOnly();
    participants = [];
    await remove();
    expect(deleted).toEqual([]);
    expect(await companyExists()).toBe(false);
  });

  it("does not unregister while the verification worker holds the session lock", async () => {
    await pool.query("INSERT INTO company_verification_log (id, company_id, status) VALUES ('busy', $1, 'inReview')", [COMPANY_ID]);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('arratech-kyc:busy', 0))");
      await expect(remove()).rejects.toThrow("Verification is already being processed");
      expect(lookups).toBe(0);
      expect(await companyExists()).toBe(true);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    await remove();
    expect(deleted).toEqual(["p1"]);
  });

  it("keeps the company if the participant listing ends without the promised cursor", async () => {
    await makeSendOnly();
    incomplete = true;
    await expect(remove()).rejects.toThrow("Incomplete participant listing");
    expect(await companyExists()).toBe(true);
    expect(deleted).toEqual([]);
  });

  it("does not contact the platform for a company using a different sending access point", async () => {
    await makeSendOnly();
    await pool.query("UPDATE peppol_companies SET access_point_provider = 'recommand-ap1' WHERE id = $1", [COMPANY_ID]);
    await remove();
    expect(lookups).toBe(0);
    expect(deleted).toEqual([]);
  });

  it("only touches the test network for a test-network playground", async () => {
    await makeSendOnly();
    testNetwork = true;
    await pool.query("UPDATE peppol_team_extensions SET is_playground = true, use_test_network = true WHERE id = $1", [TEAM_ID]);
    participants.push({ ...participants[0], id: "test", environment: "TEST" });
    await remove();
    expect(deleted).toEqual(["test"]);
  });

  it("keeps the company when its participant cannot be removed", async () => {
    failUnregister = true;
    await expect(remove()).rejects.toThrow("platform unavailable");
    expect(await companyExists()).toBe(true);
  });
});
