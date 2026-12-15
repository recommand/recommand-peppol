import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { connectTestDatabase, testDatabaseUrl } from "./harness";

// Company search matches a text column that database triggers keep current, so
// these tests write companies and identifiers as plain rows and check that the
// search follows every change without the application maintaining the column.

let pool: Pool;
let getCompanies: typeof import("../../data/companies").getCompanies;

const TEAM = "team_search";
const OTHER_TEAM = "team_search_other";

async function seedCompany(
  id: string,
  values: { teamId?: string; name: string; city?: string; vatNumber?: string | null; enterpriseNumber?: string | null }
) {
  await pool.query(
    `INSERT INTO peppol_companies (id, team_id, name, address, postal_code, city, country, vat_number, enterprise_number)
     VALUES ($1, $2, $3, 'Kaai 1', '2000', $4, 'BE', $5, $6)`,
    [id, values.teamId ?? TEAM, values.name, values.city ?? "Antwerpen", values.vatNumber ?? null, values.enterpriseNumber ?? null]
  );
}

async function seedIdentifier(id: string, companyId: string, scheme: string, identifier: string) {
  await pool.query(
    `INSERT INTO peppol_company_identifiers (id, company_id, scheme, identifier) VALUES ($1, $2, $3, $4)`,
    [id, companyId, scheme, identifier]
  );
}

async function search(term: string, limit?: number) {
  const found = await getCompanies(TEAM, { search: term, limit });
  return found.map((company) => company.id);
}

describe.skipIf(!testDatabaseUrl)("company search against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    ({ getCompanies } = await import("../../data/companies"));
  });

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE peppol_companies CASCADE");
    await pool.query("TRUNCATE teams CASCADE");
    await pool.query(`INSERT INTO teams (id, name) VALUES ($1, 'Search'), ($2, 'Other')`, [TEAM, OTHER_TEAM]);
    await seedCompany("c_noordhaven", {
      name: "Noordhaven Logistics NV",
      vatNumber: "BE0456123987",
      enterpriseNumber: "0456123987",
    });
    await seedIdentifier("ci_noordhaven_vat", "c_noordhaven", "9925", "be0456123987");
    await seedIdentifier("ci_noordhaven_kbo", "c_noordhaven", "0208", "0456123987");
    await seedCompany("c_atelier", { name: "Atelier Verbeke", city: "Gent", vatNumber: "BE0478221903" });
    await seedCompany("c_elsewhere", { teamId: OTHER_TEAM, name: "Noordhaven Elsewhere", vatNumber: "BE0456123987" });
  });

  it("finds a company by part of its name or city, in any case", async () => {
    expect(await search("noordHAVEN log")).toEqual(["c_noordhaven"]);
    expect(await search("gent")).toEqual(["c_atelier"]);
  });

  it("finds a company by its ID", async () => {
    expect(await search("c_atelier")).toEqual(["c_atelier"]);
  });

  it("finds a VAT number typed with spaces and dots", async () => {
    expect(await search("BE 0478.221.903")).toEqual(["c_atelier"]);
    expect(await search("0478 221")).toEqual(["c_atelier"]);
  });

  it("finds a Peppol identifier with or without its scheme", async () => {
    expect(await search("0208:0456123987")).toEqual(["c_noordhaven"]);
    expect(await search("9925:BE0456")).toEqual(["c_noordhaven"]);
    expect(await search("9925BE0456123987")).toEqual(["c_noordhaven"]);
  });

  it("never returns another team's companies", async () => {
    expect(await search("elsewhere")).toEqual([]);
  });

  it("limits the search to the companies asked for before it counts to the limit", async () => {
    await seedCompany("c_aalst", { name: "Aalst Logistics" });
    const found = await getCompanies(TEAM, { search: "logistics", limit: 1, companyIds: ["c_noordhaven"] });
    expect(found.map((company) => company.id)).toEqual(["c_noordhaven"]);
    expect(await getCompanies(TEAM, { search: "logistics", companyIds: [] })).toEqual([]);
  });

  it("matches % as written, not as a wildcard", async () => {
    expect(await search("%")).toEqual([]);
    expect(await search("noord%nv")).toEqual([]);
  });

  it("puts an exact number or identifier before partial matches", async () => {
    await seedCompany("c_aardvark", { name: "Aardvark BV", vatNumber: "BE10456123987" });
    expect(await search("0456123987")).toEqual(["c_noordhaven", "c_aardvark"]);
    expect(await search("0456123987", 1)).toEqual(["c_noordhaven"]);
  });

  it("follows identifiers as they are added, changed and removed", async () => {
    expect(await search("0088:5490000099015")).toEqual([]);
    await seedIdentifier("ci_atelier_gln", "c_atelier", "0088", "5490000099015");
    expect(await search("0088:5490000099015")).toEqual(["c_atelier"]);

    await pool.query(`UPDATE peppol_company_identifiers SET company_id = 'c_noordhaven' WHERE id = 'ci_atelier_gln'`);
    expect(await search("0088:5490000099015")).toEqual(["c_noordhaven"]);

    await pool.query(`DELETE FROM peppol_company_identifiers WHERE id = 'ci_atelier_gln'`);
    expect(await search("0088:5490000099015")).toEqual([]);
  });

  it("follows a renamed company", async () => {
    await pool.query(`UPDATE peppol_companies SET name = 'Studio Lens' WHERE id = 'c_atelier'`);
    expect(await search("verbeke")).toEqual([]);
    expect(await search("studio lens")).toEqual(["c_atelier"]);
  });
});
