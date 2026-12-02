import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { TEAM_ID, connectTestDatabase, seedTeamAndCompany, testDatabaseUrl } from "./harness";

// A team's branding: what is stored, what is returned, and that a
// replaced or removed logo leaves no file behind. File storage and image
// compression are replaced by recorders; the settings are real rows.

let pool: Pool;
let branding: typeof import("../../data/branding");
let stored: Map<string, string>;
let deleted: string[];

describe.skipIf(!testDatabaseUrl)("team branding against PostgreSQL", () => {
  beforeAll(async () => {
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    mock.module("@core/lib/s3", () => ({
      isS3Enabled: () => true,
      presignUrl: (key: string) => `https://files.test/${key}?signed`,
      uploadFile: async (key: string, _data: unknown, options?: { type?: string }) => {
        stored.set(key, options?.type ?? "");
        return key;
      },
      deleteFile: async (key: string) => {
        deleted.push(key);
        stored.delete(key);
      },
    }));
    mock.module("@core/lib/image", () => ({
      compressImage: async () => ({ data: Buffer.from("webp"), type: "image/webp", ext: "webp" }),
    }));
    branding = await import("../../data/branding");
    await seedTeamAndCompany(pool);
  });

  beforeEach(async () => {
    stored = new Map();
    deleted = [];
    await pool.query("DELETE FROM peppol_team_branding");
  });

  afterAll(async () => {
    await pool.end();
  });

  it("returns nothing for a team without branding", async () => {
    expect(await branding.getTeamBranding(TEAM_ID)).toEqual({
      displayName: null,
      primaryColor: null,
      primaryTextColor: null,
      logoUrl: null,
      effectivePrimaryTextColor: null,
    });
  });

  it("saves the name and colours, and picks a text colour when none is chosen", async () => {
    const saved = await branding.saveTeamBranding(TEAM_ID, {
      displayName: "Acme Invoicing",
      primaryColor: "#1d4ed8",
      primaryTextColor: null,
    });
    expect(saved).toMatchObject({
      displayName: "Acme Invoicing",
      primaryColor: "#1d4ed8",
      primaryTextColor: null,
      effectivePrimaryTextColor: "#ffffff",
    });
    expect(await branding.getTeamBranding(TEAM_ID)).toEqual(saved);
  });

  it("replaces earlier settings, and drops a text colour without a primary colour", async () => {
    await branding.saveTeamBranding(TEAM_ID, {
      displayName: "Acme",
      primaryColor: "#facc15",
      primaryTextColor: "#0f172a",
    });
    const saved = await branding.saveTeamBranding(TEAM_ID, {
      displayName: null,
      primaryColor: null,
      primaryTextColor: "#0f172a",
    });
    expect(saved).toMatchObject({ displayName: null, primaryColor: null, primaryTextColor: null });
  });

  it("keeps the logo when the name and colours change", async () => {
    await branding.saveTeamBrandingLogo(TEAM_ID, { data: new ArrayBuffer(4), type: "image/png" });
    const saved = await branding.saveTeamBranding(TEAM_ID, {
      displayName: "Acme",
      primaryColor: null,
      primaryTextColor: null,
    });
    expect(saved.logoUrl).toBe(`https://files.test/teams/${TEAM_ID}/branding/logo.webp?signed`);
  });

  it("converts a raster logo, stores SVG as it is, and removes the logo it replaces", async () => {
    const png = await branding.saveTeamBrandingLogo(TEAM_ID, { data: new ArrayBuffer(4), type: "image/png" });
    expect(png.logoUrl).toContain("/branding/logo.webp");
    expect(stored.get(`teams/${TEAM_ID}/branding/logo.webp`)).toBe("image/webp");

    const svg = await branding.saveTeamBrandingLogo(TEAM_ID, {
      data: new TextEncoder().encode("<svg/>").buffer as ArrayBuffer,
      type: "image/svg+xml",
    });
    expect(svg.logoUrl).toContain("/branding/logo.svg");
    expect(deleted).toEqual([`teams/${TEAM_ID}/branding/logo.webp`]);
  });

  it("does not delete a logo that was written over under the same key", async () => {
    await branding.saveTeamBrandingLogo(TEAM_ID, { data: new ArrayBuffer(4), type: "image/png" });
    await branding.saveTeamBrandingLogo(TEAM_ID, { data: new ArrayBuffer(4), type: "image/jpeg" });
    expect(deleted).toEqual([]);
    expect(stored.has(`teams/${TEAM_ID}/branding/logo.webp`)).toBe(true);
  });

  it("removes the logo and its file, and does nothing without one", async () => {
    await branding.saveTeamBrandingLogo(TEAM_ID, { data: new ArrayBuffer(4), type: "image/png" });
    const removed = await branding.removeTeamBrandingLogo(TEAM_ID);
    expect(removed.logoUrl).toBeNull();
    expect(deleted).toEqual([`teams/${TEAM_ID}/branding/logo.webp`]);

    expect((await branding.removeTeamBrandingLogo(TEAM_ID)).logoUrl).toBeNull();
    expect(deleted).toHaveLength(1);
  });

  it("disappears with its team", async () => {
    await pool.query(`INSERT INTO teams (id, name) VALUES ('team_gone', 'Gone')`);
    await branding.saveTeamBranding("team_gone", { displayName: "Gone", primaryColor: null, primaryTextColor: null });
    await pool.query(`DELETE FROM teams WHERE id = 'team_gone'`);
    const { rows } = await pool.query(`SELECT 1 FROM peppol_team_branding WHERE team_id = 'team_gone'`);
    expect(rows).toHaveLength(0);
  });
});
