import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import {
  COMPANY_ID,
  TEAM_ID,
  connectTestDatabase,
  seedDocument,
  seedTeamAndCompany,
  testDatabaseUrl,
  truncateDocumentData,
} from "./harness";

let pool: Pool;
let getOverviewOnboarding: typeof import("../../data/overview-onboarding").getOverviewOnboarding;

const USER_ID = "usr_onboarding_test";
const PLAYGROUND_ID = "team_onboarding_playground";
const OTHER_PLAYGROUND_ID = "team_onboarding_playground_other";

describe.skipIf(!testDatabaseUrl)("overview onboarding against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    getOverviewOnboarding = (await import("../../data/overview-onboarding")).getOverviewOnboarding;
    await seedTeamAndCompany(pool);
    await pool.query(
      `INSERT INTO users (id, email, password_hash) VALUES ($1, 'onboarding@example.test', 'x') ON CONFLICT (id) DO NOTHING`,
      [USER_ID]
    );
    for (const id of [PLAYGROUND_ID, OTHER_PLAYGROUND_ID]) {
      await pool.query(`INSERT INTO teams (id, name) VALUES ($1, 'Playground') ON CONFLICT (id) DO NOTHING`, [id]);
      await pool.query(
        `INSERT INTO peppol_team_extensions (id, is_playground, use_test_network) VALUES ($1, true, false) ON CONFLICT (id) DO NOTHING`,
        [id]
      );
    }
    // The user is in the team and in one playground; the other playground is someone else's.
    await pool.query(
      `INSERT INTO team_members (team_id, user_id) VALUES ($1, $3), ($2, $3) ON CONFLICT DO NOTHING`,
      [TEAM_ID, PLAYGROUND_ID, USER_ID]
    );
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  it("tells whether the team has a document and the user's playground sent one", async () => {
    await truncateDocumentData(pool);

    const empty = await getOverviewOnboarding(TEAM_ID, USER_ID);
    expect(empty.hasDocument).toBe(false);
    expect(empty.playgroundTeamId).toBe(PLAYGROUND_ID);
    expect(empty.hasSentPlaygroundDocument).toBe(false);

    // Another user's playground does not count.
    await seedDocument(pool, { id: "elsewhere" });
    await pool.query(`UPDATE peppol_transmitted_documents SET team_id = $1 WHERE id = 'elsewhere'`, [OTHER_PLAYGROUND_ID]);
    expect((await getOverviewOnboarding(TEAM_ID, USER_ID)).hasSentPlaygroundDocument).toBe(false);

    // A received document in the playground is not a sent one.
    await seedDocument(pool, { id: "playground_received", direction: "incoming" });
    await pool.query(`UPDATE peppol_transmitted_documents SET team_id = $1 WHERE id = 'playground_received'`, [PLAYGROUND_ID]);
    expect((await getOverviewOnboarding(TEAM_ID, USER_ID)).hasSentPlaygroundDocument).toBe(false);

    await seedDocument(pool, { id: "from_playground" });
    await pool.query(`UPDATE peppol_transmitted_documents SET team_id = $1 WHERE id = 'from_playground'`, [PLAYGROUND_ID]);
    const afterPlayground = await getOverviewOnboarding(TEAM_ID, USER_ID);
    expect(afterPlayground.hasSentPlaygroundDocument).toBe(true);
    expect(afterPlayground.hasDocument).toBe(false);

    // A received document puts the team past onboarding as much as a sent one.
    await seedDocument(pool, { id: "received", direction: "incoming" });
    expect((await getOverviewOnboarding(TEAM_ID, USER_ID)).hasDocument).toBe(true);

    // Without a user, as with an API key, there are no playgrounds to look at.
    const withoutUser = await getOverviewOnboarding(TEAM_ID, null);
    expect(withoutUser.playgroundTeamId).toBeNull();
    expect(withoutUser.hasSentPlaygroundDocument).toBe(false);
  });

  it("gives each company's current verification session", async () => {
    await pool.query(`DELETE FROM company_verification_log`);
    const session = async (id: string, status: string, createdAt: string, withdrawn = false) =>
      pool.query(
        `INSERT INTO company_verification_log (id, company_id, status, created_at, withdrawal) VALUES ($1, $2, $3, $4, $5)`,
        [
          id,
          COMPANY_ID,
          status,
          createdAt,
          withdrawn
            ? JSON.stringify({ withdrawnAt: createdAt, inFavorOf: "cvl_first", byUserId: USER_ID, reason: "test" })
            : null,
        ]
      );

    expect((await getOverviewOnboarding(TEAM_ID, USER_ID)).companies).toEqual([
      expect.objectContaining({ id: COMPANY_ID, country: "FR", isVerified: false, verification: null }),
    ]);

    await session("cvl_first", "idVerificationRequested", "2026-10-01T09:00:00Z");
    // A later session that support withdrew leaves the earlier one current.
    await session("cvl_withdrawn", "opened", "2026-10-02T09:00:00Z", true);
    const [company] = (await getOverviewOnboarding(TEAM_ID, USER_ID)).companies;
    expect(company.verification).toEqual({
      status: "idVerificationRequested",
      startedAt: new Date("2026-10-01T09:00:00Z"),
    });

    expect((await getOverviewOnboarding("team_someone_else", USER_ID)).companies).toEqual([]);
  });
});
