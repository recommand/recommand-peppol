import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { COMPANY_ID, TEAM_ID, connectTestDatabase, seedTeamAndCompany, testDatabaseUrl } from "./harness";

// Deleting a company on the French platform removes its participant there first,
// whether or not the company was verified: the platform holds a participant for a
// company from the moment its KYC is filed. Asserted against PostgreSQL, because which
// company and team settings the deletion reads is a query.

let pool: Pool;
let deleteCompany: typeof import("../../data/companies").deleteCompany;
const unregistered: { companyId: string; useTestNetwork: boolean }[] = [];
let failUnregister = false;

async function companyExists() {
  const { rows } = await pool.query(`SELECT id FROM peppol_companies WHERE id = $1`, [COMPANY_ID]);
  return rows.length === 1;
}

describe.skipIf(!testDatabaseUrl)("deleting a company against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    mock.module("@peppol/utils/system-notifications/telegram", () => ({ sendSystemAlert: () => {} }));
    const providers = await import("../../data/smp-providers");
    mock.module("@peppol/data/smp-providers", () => ({
      ...providers,
      unregisterCompanyRegistrations: async (options: { companyId: string; useTestNetwork: boolean }) => {
        if (failUnregister) throw new Error("platform unavailable");
        unregistered.push(options);
      },
    }));
    ({ deleteCompany } = await import("../../data/companies"));
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    unregistered.length = 0;
    failUnregister = false;
    await seedTeamAndCompany(pool);
    await pool.query(`UPDATE peppol_team_extensions SET verification_requirements = 'strict' WHERE id = $1`, [TEAM_ID]);
    await pool.query(`UPDATE peppol_companies SET is_verified = false, is_smp_recipient = true WHERE id = $1`, [COMPANY_ID]);
  });

  it("removes the participant of an unverified company before the company", async () => {
    await deleteCompany({ teamId: TEAM_ID, companyId: COMPANY_ID });

    expect(unregistered).toEqual([{ companyId: COMPANY_ID, useTestNetwork: false }]);
    expect(await companyExists()).toBe(false);
  });

  it("removes the participant of a send-only company", async () => {
    await pool.query(`UPDATE peppol_companies SET is_smp_recipient = false, is_verified = true WHERE id = $1`, [COMPANY_ID]);

    await deleteCompany({ teamId: TEAM_ID, companyId: COMPANY_ID });

    expect(unregistered).toHaveLength(1);
    expect(await companyExists()).toBe(false);
  });

  it("keeps the company when its participant cannot be removed, so nothing is orphaned", async () => {
    failUnregister = true;

    await expect(deleteCompany({ teamId: TEAM_ID, companyId: COMPANY_ID })).rejects.toThrow("platform unavailable");

    expect(await companyExists()).toBe(true);
  });
});
