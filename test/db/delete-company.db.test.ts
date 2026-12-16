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
    mock.module("@peppol/utils/system-notifications/telegram", () => ({ sendSystemAlert: () => {} }));
    const client = await import("../../data/at/client");
    mock.module("@peppol/data/at/client", () => ({
      ...client,
      getArratechConfig: () => ({ orgId: "org", smpRef: "smp", apRef: "ap" }),
      fetchArratech: async (path: string, options: RequestInit & { useTestNetwork: boolean }) => {
        expect(options.useTestNetwork).toBe(false);
        const url = new URL(path, "https://example.test");
        expect(url.pathname).toBe("/orgs/org/participants");
        expect(url.searchParams.getAll("filter")).toContain("environment:eq:PROD");
        if (url.searchParams.get("lastEvaluatedKey") === "next") return Response.json({ items: participants });
        return Response.json({ items: [], pagination: { hasMore: true, lastEvaluatedKey: "next" } });
      },
      fetchArratechJson: async (path: string, options: RequestInit & { useTestNetwork: boolean }) => {
        expect(options.useTestNetwork).toBe(false);
        if (path === "/orgs/org/participants/batch-delete" && options.method === "POST") {
          if (failUnregister) throw new Error("platform unavailable");
          deleted.push(...JSON.parse(String(options.body)).ids);
          return {};
        }
        const url = new URL(path, "https://example.test");
        expect(url.pathname).toBe("/orgs/org/participants");
        // Some searches also return external participants. Receiving companies must leave them alone.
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
    participants = [participant];
    await pool.query("TRUNCATE peppol_companies CASCADE");
    await seedTeamAndCompany(pool);
    await pool.query("UPDATE peppol_team_extensions SET verification_requirements = 'strict' WHERE id = $1", [TEAM_ID]);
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

  it("keeps a participant another send-only company shares", async () => {
    await makeSendOnly();
    await addOtherHolder(false);
    await remove();
    expect(deleted).toEqual([]);
    expect(await companyExists()).toBe(false);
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

  it("keeps the company when its participant cannot be removed", async () => {
    failUnregister = true;
    await expect(remove()).rejects.toThrow("platform unavailable");
    expect(await companyExists()).toBe(true);
  });
});
