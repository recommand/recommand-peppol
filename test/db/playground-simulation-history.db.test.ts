import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { COMPANY_ID, TEAM_ID, connectTestDatabase, seedTeamAndCompany, testDatabaseUrl } from "./harness";

// The Playground page loads a team's simulations a page at a time, each page after
// the last simulation of the one before. Two simulations can share a timestamp, and
// a timestamp holds microseconds that a JavaScript date drops, so the paging is
// asserted against a real PostgreSQL.

const OTHER_TEAM_ID = "team_db_test_other";
const OTHER_COMPANY_ID = "cmp_db_test_other";

let pool: Pool;
let simulations: typeof import("../../data/playground/simulations");

async function record(id: string, createdAt: string, teamId = TEAM_ID, companyId = COMPANY_ID) {
  await pool.query(
    `INSERT INTO peppol_playground_simulations (id, team_id, company_id, type, outcome, run_rules, created_at)
     VALUES ($1, $2, $3, 'incoming_document', 'received', true, $4)`,
    [id, teamId, companyId, createdAt],
  );
}

/** Every page of the team's simulations, as the page loads them one after another. */
async function allPages(limit: number) {
  const pages: string[][] = [];
  let cursor: string | null = null;
  do {
    const page = await simulations.listSimulations(TEAM_ID, { limit, cursor });
    pages.push(page.simulations.map((simulation) => simulation.id));
    cursor = page.nextCursor;
  } while (cursor && pages.length < 20);
  return pages;
}

describe.skipIf(!testDatabaseUrl)("playground simulation history against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    simulations = await import("../../data/playground/simulations");
    await seedTeamAndCompany(pool);
    await pool.query("UPDATE peppol_team_extensions SET is_playground = true WHERE id = $1", [TEAM_ID]);
    await pool.query(`INSERT INTO teams (id, name) VALUES ($1, 'Other team') ON CONFLICT (id) DO NOTHING`, [
      OTHER_TEAM_ID,
    ]);
    await pool.query(
      `INSERT INTO peppol_team_extensions (id, is_playground, use_test_network) VALUES ($1, true, false)
       ON CONFLICT (id) DO NOTHING`,
      [OTHER_TEAM_ID],
    );
    await pool.query(
      `INSERT INTO peppol_companies (id, team_id, name, address, postal_code, city, country, access_point_provider, smp_provider)
       VALUES ($1, $2, 'Other SARL', '1 Rue', '75001', 'Paris', 'FR', 'at-shared-ap-fr', 'at-shared-smp-fr')
       ON CONFLICT (id) DO NOTHING`,
      [OTHER_COMPANY_ID, OTHER_TEAM_ID],
    );
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE peppol_playground_simulations");
  });

  it("returns every simulation once, newest first, across pages", async () => {
    // Two pairs share a timestamp, and two differ only in their microseconds.
    await record("sim_a", "2026-12-18T09:00:00.000001Z");
    await record("sim_b", "2026-12-18T09:00:00.000002Z");
    await record("sim_c", "2026-12-18T09:01:00Z");
    await record("sim_d", "2026-12-18T09:01:00Z");
    await record("sim_e", "2026-12-18T09:02:00Z");
    await record("sim_f", "2026-12-18T09:02:00Z");
    await record("sim_g", "2026-12-18T09:03:00Z");

    expect(await allPages(2)).toEqual([
      ["sim_g", "sim_f"],
      ["sim_e", "sim_d"],
      ["sim_c", "sim_b"],
      ["sim_a"],
    ]);
  });

  it("says there is no next page when the last page is full", async () => {
    await record("sim_a", "2026-12-18T09:00:00Z");
    await record("sim_b", "2026-12-18T09:01:00Z");

    const page = await simulations.listSimulations(TEAM_ID, { limit: 2 });
    expect(page.simulations.map((simulation) => simulation.id)).toEqual(["sim_b", "sim_a"]);
    expect(page.nextCursor).toBeNull();
  });

  it("ends the list on a cursor that is not one of the team's simulations", async () => {
    await record("sim_mine", "2026-12-18T09:00:00Z");
    await record("sim_theirs", "2026-12-18T10:00:00Z", OTHER_TEAM_ID, OTHER_COMPANY_ID);

    expect((await simulations.listSimulations(TEAM_ID, { cursor: "sim_unknown" })).simulations).toEqual([]);
    expect((await simulations.listSimulations(TEAM_ID, { cursor: "sim_theirs" })).simulations).toEqual([]);
    expect((await simulations.listSimulations(TEAM_ID)).simulations.map((simulation) => simulation.id)).toEqual([
      "sim_mine",
    ]);
  });
});
