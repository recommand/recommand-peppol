import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { TEAM_ID, connectTestDatabase, seedTeamAndCompany, testDatabaseUrl } from "./harness";

// A team's branding: what is stored, what is returned, and that a
// replaced or removed logo leaves no file behind. File storage and image
// compression are replaced by recorders; the settings are real rows.

let pool: Pool;
let branding: typeof import("../../data/branding");
let entitlements: typeof import("../../lib/entitlements");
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
    entitlements = await import("../../lib/entitlements");
    await seedTeamAndCompany(pool);
  });

  beforeEach(async () => {
    stored = new Map();
    deleted = [];
    await pool.query("DELETE FROM peppol_team_branding");
  });

  describe("on public pages", () => {
    const resolveBranding = (decide: () => Promise<{ allowed: boolean }>) => {
      entitlements.clearEntitlementResolver();
      entitlements.registerEntitlementResolver(async (_teamId, entitlementId) =>
        entitlementId === entitlements.PEPPOL_ENTITLEMENTS.BRANDING ? decide() : { allowed: true }
      );
    };

    afterAll(() => {
      entitlements.clearEntitlementResolver();
    });

    it("shows the branding of a team that holds the entitlement", async () => {
      resolveBranding(async () => ({ allowed: true }));
      await branding.saveTeamBranding(TEAM_ID, { displayName: "Acme", primaryColor: "#1d4ed8", primaryTextColor: null, secondaryColor: null, secondaryTextColor: null, backgroundColor: null, backgroundTextColor: null, cornerRadius: null, fontFamily: null, supportEmail: null });
      expect(await branding.getPublicBranding(TEAM_ID)).toEqual({
        displayName: "Acme",
        logoUrl: null,
        primaryColor: "#1d4ed8",
        primaryTextColor: null,
        secondaryColor: null,
        secondaryTextColor: null,
        backgroundColor: null,
        backgroundTextColor: null,
        cornerRadius: null,
        fontFamily: null, supportEmail: null,
      });
    });

    it("shows a secondary colour on its own", async () => {
      resolveBranding(async () => ({ allowed: true }));
      await branding.saveTeamBranding(TEAM_ID, { displayName: null, primaryColor: null, primaryTextColor: null, secondaryColor: "#fff7e0", secondaryTextColor: null, backgroundColor: null, backgroundTextColor: null, cornerRadius: null, fontFamily: null, supportEmail: null });
      expect(await branding.getPublicBranding(TEAM_ID)).toEqual({
        displayName: null,
        logoUrl: null,
        primaryColor: null,
        primaryTextColor: null,
        secondaryColor: "#fff7e0",
        secondaryTextColor: null,
        backgroundColor: null,
        backgroundTextColor: null,
        cornerRadius: null,
        fontFamily: null, supportEmail: null,
      });
    });

    it("shows a corner size on its own, square corners included", async () => {
      resolveBranding(async () => ({ allowed: true }));
      await branding.saveTeamBranding(TEAM_ID, { displayName: null, primaryColor: null, primaryTextColor: null, secondaryColor: null, secondaryTextColor: null, backgroundColor: null, backgroundTextColor: null, cornerRadius: 0, fontFamily: null, supportEmail: null });
      expect((await branding.getPublicBranding(TEAM_ID))?.cornerRadius).toBe(0);
    });

    it("shows a font on its own", async () => {
      resolveBranding(async () => ({ allowed: true }));
      await branding.saveTeamBranding(TEAM_ID, { displayName: null, primaryColor: null, primaryTextColor: null, secondaryColor: null, secondaryTextColor: null, backgroundColor: null, backgroundTextColor: null, cornerRadius: null, fontFamily: "lora", supportEmail: null });
      expect((await branding.getPublicBranding(TEAM_ID))?.fontFamily).toBe("lora");
    });

    it("shows nothing for a team without the entitlement, and keeps what it saved", async () => {
      resolveBranding(async () => ({ allowed: false }));
      await branding.saveTeamBranding(TEAM_ID, { displayName: "Acme", primaryColor: "#1d4ed8", primaryTextColor: null, secondaryColor: null, secondaryTextColor: null, backgroundColor: null, backgroundTextColor: null, cornerRadius: null, fontFamily: null, supportEmail: null });
      expect(await branding.getPublicBranding(TEAM_ID)).toBeNull();
      expect((await branding.getTeamBranding(TEAM_ID)).displayName).toBe("Acme");
    });

    it("shows nothing for a team that has not set anything", async () => {
      resolveBranding(async () => ({ allowed: true }));
      expect(await branding.getPublicBranding(TEAM_ID)).toBeNull();
      await branding.saveTeamBranding(TEAM_ID, { displayName: null, primaryColor: null, primaryTextColor: null, secondaryColor: null, secondaryTextColor: null, backgroundColor: null, backgroundTextColor: null, cornerRadius: null, fontFamily: null, supportEmail: null });
      expect(await branding.getPublicBranding(TEAM_ID)).toBeNull();
    });

    it("shows a support email address on its own", async () => {
      resolveBranding(async () => ({ allowed: true }));
      await branding.saveTeamBranding(TEAM_ID, { displayName: null, primaryColor: null, primaryTextColor: null, secondaryColor: null, secondaryTextColor: null, backgroundColor: null, backgroundTextColor: null, cornerRadius: null, fontFamily: null, supportEmail: "help@acme.example" });
      expect((await branding.getPublicBranding(TEAM_ID))?.supportEmail).toBe("help@acme.example");
    });

    it("shows the page without branding when the entitlement cannot be checked", async () => {
      resolveBranding(async () => {
        throw new Error("resolver unavailable");
      });
      await branding.saveTeamBranding(TEAM_ID, { displayName: "Acme", primaryColor: null, primaryTextColor: null, secondaryColor: null, secondaryTextColor: null, backgroundColor: null, backgroundTextColor: null, cornerRadius: null, fontFamily: null, supportEmail: null });
      expect(await branding.getPublicBranding(TEAM_ID)).toBeNull();
    });
  });

  afterAll(async () => {
    await pool.end();
  });

  it("returns nothing for a team without branding", async () => {
    expect(await branding.getTeamBranding(TEAM_ID)).toEqual({
      displayName: null,
      primaryColor: null,
      primaryTextColor: null,
      secondaryColor: null,
      secondaryTextColor: null,
      backgroundColor: null,
      backgroundTextColor: null,
      cornerRadius: null,
      fontFamily: null,
      supportEmail: null,
      logoUrl: null,
      effectivePrimaryTextColor: null,
    });
  });

  it("saves the name and colours, and picks a text colour when none is chosen", async () => {
    const saved = await branding.saveTeamBranding(TEAM_ID, {
      displayName: "Acme Invoicing",
      primaryColor: "#1d4ed8",
      primaryTextColor: null,
      secondaryColor: "#fff7e0",
      secondaryTextColor: null,
      backgroundColor: null,
      backgroundTextColor: null,
      cornerRadius: null,
      fontFamily: null, supportEmail: null,
    });
    expect(saved).toMatchObject({
      displayName: "Acme Invoicing",
      primaryColor: "#1d4ed8",
      primaryTextColor: null,
      secondaryColor: "#fff7e0",
      secondaryTextColor: null,
      backgroundColor: null,
      backgroundTextColor: null,
      cornerRadius: null,
      fontFamily: null, supportEmail: null,
      effectivePrimaryTextColor: "#ffffff",
    });
    expect(await branding.getTeamBranding(TEAM_ID)).toEqual(saved);
  });

  it("replaces earlier settings, and drops a text colour without a primary colour", async () => {
    await branding.saveTeamBranding(TEAM_ID, {
      displayName: "Acme",
      primaryColor: "#facc15",
      primaryTextColor: "#0f172a",
      secondaryColor: "#fff7e0",
      secondaryTextColor: null,
      backgroundColor: null,
      backgroundTextColor: null,
      cornerRadius: null,
      fontFamily: null, supportEmail: null,
    });
    const saved = await branding.saveTeamBranding(TEAM_ID, {
      displayName: null,
      primaryColor: null,
      primaryTextColor: "#0f172a",
      secondaryColor: null,
      secondaryTextColor: null,
      backgroundColor: null,
      backgroundTextColor: null,
      cornerRadius: null,
      fontFamily: null, supportEmail: null,
    });
    expect(saved).toMatchObject({ displayName: null, primaryColor: null, primaryTextColor: null, secondaryColor: null, secondaryTextColor: null, backgroundColor: null, backgroundTextColor: null, cornerRadius: null, fontFamily: null, supportEmail: null });
  });

  it("stores the corner size, and ignores a stored size out of range", async () => {
    const saved = await branding.saveTeamBranding(TEAM_ID, {
      displayName: null,
      primaryColor: null,
      primaryTextColor: null,
      secondaryColor: null,
      secondaryTextColor: null,
      backgroundColor: null,
      backgroundTextColor: null,
      cornerRadius: 20,
      fontFamily: null, supportEmail: null,
    });
    expect(saved.cornerRadius).toBe(20);
    await pool.query(`UPDATE peppol_team_branding SET corner_radius = 99 WHERE team_id = $1`, [TEAM_ID]);
    expect((await branding.getTeamBranding(TEAM_ID)).cornerRadius).toBeNull();
  });

  it("stores the font, and ignores a stored font that is not on the list", async () => {
    const saved = await branding.saveTeamBranding(TEAM_ID, {
      displayName: null,
      primaryColor: null,
      primaryTextColor: null,
      secondaryColor: null,
      secondaryTextColor: null,
      backgroundColor: null,
      backgroundTextColor: null,
      cornerRadius: null,
      fontFamily: "inter", supportEmail: null,
    });
    expect(saved.fontFamily).toBe("inter");
    await pool.query(`UPDATE peppol_team_branding SET font_family = 'Comic Sans' WHERE team_id = $1`, [TEAM_ID]);
    expect((await branding.getTeamBranding(TEAM_ID)).fontFamily).toBeNull();
  });

  it("keeps the logo when the name and colours change", async () => {
    await branding.saveTeamBrandingLogo(TEAM_ID, { data: new ArrayBuffer(4), type: "image/png" });
    const saved = await branding.saveTeamBranding(TEAM_ID, {
      displayName: "Acme",
      primaryColor: null,
      primaryTextColor: null,
      secondaryColor: null,
      secondaryTextColor: null,
      backgroundColor: null,
      backgroundTextColor: null,
      cornerRadius: null,
      fontFamily: null, supportEmail: null,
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

  it("stores a text colour on the secondary colour, and drops it without one", async () => {
    const saved = await branding.saveTeamBranding(TEAM_ID, {
      displayName: null,
      primaryColor: null,
      primaryTextColor: null,
      secondaryColor: "#1e1b4b",
      secondaryTextColor: "#fde68a",
      backgroundColor: null,
      backgroundTextColor: null,
      cornerRadius: null,
      fontFamily: null,
      supportEmail: null,
    });
    expect(saved).toMatchObject({ secondaryColor: "#1e1b4b", secondaryTextColor: "#fde68a" });
    const cleared = await branding.saveTeamBranding(TEAM_ID, {
      displayName: null,
      primaryColor: null,
      primaryTextColor: null,
      secondaryColor: null,
      secondaryTextColor: "#fde68a",
      backgroundColor: null,
      backgroundTextColor: null,
      cornerRadius: null,
      fontFamily: null,
      supportEmail: null,
    });
    expect(cleared.secondaryTextColor).toBeNull();
  });

  it("stores a background colour and its text colour, and drops the text colour without one", async () => {
    const saved = await branding.saveTeamBranding(TEAM_ID, {
      displayName: null,
      primaryColor: null,
      primaryTextColor: null,
      secondaryColor: null,
      secondaryTextColor: null,
      backgroundColor: "#111827",
      backgroundTextColor: "#f9fafb",
      cornerRadius: null,
      fontFamily: null,
      supportEmail: null,
    });
    expect(saved).toMatchObject({ backgroundColor: "#111827", backgroundTextColor: "#f9fafb" });
    const cleared = await branding.saveTeamBranding(TEAM_ID, {
      displayName: null,
      primaryColor: null,
      primaryTextColor: null,
      secondaryColor: null,
      secondaryTextColor: null,
      backgroundColor: null,
      backgroundTextColor: "#f9fafb",
      cornerRadius: null,
      fontFamily: null,
      supportEmail: null,
    });
    expect(cleared.backgroundTextColor).toBeNull();
  });

  it("stores the support email address", async () => {
    const saved = await branding.saveTeamBranding(TEAM_ID, {
      displayName: null,
      primaryColor: null,
      primaryTextColor: null,
      secondaryColor: null,
      secondaryTextColor: null,
      backgroundColor: null,
      backgroundTextColor: null,
      cornerRadius: null,
      fontFamily: null,
      supportEmail: "help@acme.example",
    });
    expect(saved.supportEmail).toBe("help@acme.example");
  });

  it("disappears with its team", async () => {
    await pool.query(`INSERT INTO teams (id, name) VALUES ('team_gone', 'Gone')`);
    await branding.saveTeamBranding("team_gone", { displayName: "Gone", primaryColor: null, primaryTextColor: null, secondaryColor: null, secondaryTextColor: null, backgroundColor: null, backgroundTextColor: null, cornerRadius: null, fontFamily: null, supportEmail: null });
    await pool.query(`DELETE FROM teams WHERE id = 'team_gone'`);
    const { rows } = await pool.query(`SELECT 1 FROM peppol_team_branding WHERE team_id = 'team_gone'`);
    expect(rows).toHaveLength(0);
  });
});
