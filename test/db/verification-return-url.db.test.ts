import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { connectTestDatabase, testDatabaseUrl } from "./harness";

// The return URL a team passes when it starts a verification is kept on the
// session, so the status page can send the representative back. Continuing the
// open session keeps it unless a new one is passed, and a session started from an
// old link carries the URL of that link's session.

const TEAM = "team_return";
const COMPANY = "c_return";

let pool: Pool;
let createCompanyVerificationLog: typeof import("../../data/company-verification").createCompanyVerificationLog;
let continueVerificationFromSession: typeof import("../../data/company-verification").continueVerificationFromSession;

describe.skipIf(!testDatabaseUrl)("the return URL of a verification session", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    process.env.BASE_URL = "https://app.example";
    ({ createCompanyVerificationLog, continueVerificationFromSession } = await import("../../data/company-verification"));
    await pool.query(`INSERT INTO teams (id, name) VALUES ($1, $1) ON CONFLICT DO NOTHING`, [TEAM]);
    await pool.query(
      `INSERT INTO peppol_team_extensions (id, is_playground, use_test_network, verification_requirements) VALUES ($1, false, false, 'strict') ON CONFLICT DO NOTHING`,
      [TEAM]
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE peppol_companies CASCADE");
    await pool.query(
      `INSERT INTO peppol_companies (id, team_id, name, address, postal_code, city, country, enterprise_number_scheme, enterprise_number,
         is_smp_recipient, access_point_provider, smp_provider)
       VALUES ($1, $2, 'Example BV', 'Straat 1', '9000', 'Gent', 'BE', '0208', '0123456749', true, 'recommand-ap1', 'recommand-smp1')`,
      [COMPANY, TEAM]
    );
  });

  const request = (returnUrl?: string) => createCompanyVerificationLog({ teamId: TEAM, companyId: COMPANY, returnUrl });

  it("stores the URL on a new session, and none when it is left out", async () => {
    expect((await request("https://app.example.com/a")).log.returnUrl).toBe("https://app.example.com/a");
    await pool.query(`UPDATE company_verification_log SET status = 'rejected'`);
    expect((await request()).log.returnUrl).toBeNull();
  });

  it("keeps the URL when the open session is continued without one, and replaces it with a new one", async () => {
    const first = await request("https://app.example.com/a");
    expect(await request()).toMatchObject({ created: false, log: { id: first.log.id, returnUrl: "https://app.example.com/a" } });
    expect(await request("https://app.example.com/b")).toMatchObject({ created: false, log: { id: first.log.id, returnUrl: "https://app.example.com/b" } });
    const { rows } = await pool.query(`SELECT return_url FROM company_verification_log WHERE id = $1`, [first.log.id]);
    expect(rows[0].return_url).toBe("https://app.example.com/b");
  });

  it("carries the URL of an old link's session into the session started from it", async () => {
    const first = await request("https://app.example.com/a");
    await pool.query(`UPDATE company_verification_log SET status = 'rejected', error_message = 'Document unreadable' WHERE id = $1`, [first.log.id]);
    const retry = await continueVerificationFromSession(first.log.id);
    expect(retry.created).toBe(true);
    expect(retry.log.returnUrl).toBe("https://app.example.com/a");
  });
});
