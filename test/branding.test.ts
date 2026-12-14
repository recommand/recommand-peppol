import { describe, expect, it } from "bun:test";
import {
  BRANDING_FONTS,
  BRANDING_FONT_IDS,
  brandingFontStack,
  isBrandingFontId,
  BRANDING_CORNER_RADIUS_MAX,
  BRANDING_CORNER_RADIUS_MIN,
  cornerRadiusValues,
  DARK_PAGE_BACKGROUND,
  DARK_TEXT_COLOR,
  LIGHT_PAGE_BACKGROUND,
  LIGHT_TEXT_COLOR,
  MIN_TEXT_CONTRAST,
  brandingColors,
  contrastRatio,
  effectiveTextColor,
  isBrandingCornerRadius,
  mixHexColors,
  normalizeHexColor,
  pickTextColor,
  primaryOnPageContrast,
} from "@peppol/lib/branding";

describe("normalizeHexColor", () => {
  it.each([
    ["#1D4ED8", "#1d4ed8"],
    ["1d4ed8", "#1d4ed8"],
    ["#fff", "#ffffff"],
    ["abc", "#aabbcc"],
    ["  #000000  ", "#000000"],
  ])("reads %p as %p", (input, expected) => {
    expect(normalizeHexColor(input)).toBe(expected);
  });

  it.each(["", "#", "#12345", "#1234567", "#ggg", "blue", "rgb(0,0,0)", "#ffff"])("refuses %p", (input) => {
    expect(normalizeHexColor(input)).toBeNull();
  });
});

describe("contrastRatio", () => {
  it("is 21 for black on white and 1 for a colour on itself", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#1d4ed8", "#1d4ed8")).toBeCloseTo(1, 5);
  });

  it("does not depend on the order of the colours", () => {
    expect(contrastRatio("#1d4ed8", "#ffffff")).toBeCloseTo(contrastRatio("#ffffff", "#1d4ed8"), 10);
  });

  it("matches the WCAG reference for #777777 on white", () => {
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });
});

describe("pickTextColor", () => {
  it.each(["#000000", "#1d4ed8", "#7c3aed", "#b91c1c", "#0f172a"])("picks light text on dark %p", (background) => {
    expect(pickTextColor(background)).toBe(LIGHT_TEXT_COLOR);
  });

  it.each(["#ffffff", "#facc15", "#a3e635", "#e2e8f0", "#fde68a"])("picks dark text on light %p", (background) => {
    expect(pickTextColor(background)).toBe(DARK_TEXT_COLOR);
  });

  it("always reaches at least WCAG AA large-text contrast", () => {
    for (let value = 0; value <= 255; value += 15) {
      const hex = value.toString(16).padStart(2, "0");
      for (const background of [`#${hex}${hex}${hex}`, `#${hex}0000`, `#00${hex}00`, `#0000${hex}`]) {
        expect(contrastRatio(background, pickTextColor(background))).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

describe("effectiveTextColor", () => {
  it("keeps the team's own text colour", () => {
    expect(effectiveTextColor("#1d4ed8", "#fde68a")).toBe("#fde68a");
  });

  it("picks one without it", () => {
    expect(effectiveTextColor("#1d4ed8", null)).toBe(LIGHT_TEXT_COLOR);
  });
});

describe("mixHexColors", () => {
  it("keeps the first colour at 0 and gives the second at 1", () => {
    expect(mixHexColors("#1d4ed8", "#ffffff", 0)).toBe("#1d4ed8");
    expect(mixHexColors("#1d4ed8", "#ffffff", 1)).toBe("#ffffff");
  });

  it("mixes each channel", () => {
    expect(mixHexColors("#000000", "#ffffff", 0.5)).toBe("#808080");
  });
});

const colors = (primaryColor: string | null, primaryTextColor: string | null = null, secondaryColor: string | null = null) =>
  brandingColors({ primaryColor, primaryTextColor, secondaryColor });

describe("brandingColors", () => {
  it("uses every picked colour exactly as set, whatever the combination", () => {
    const samples = ["#ffc225", "#1e3a8a", "#0891b2", "#000000", "#ffffff", "#7c3aed", "#fde68a"];
    for (const primary of samples) {
      for (const text of [null, ...samples]) {
        for (const secondary of [null, ...samples]) {
          const result = colors(primary, text, secondary);
          expect(result.primary).toBe(primary);
          if (text) expect(result.primaryForeground).toBe(text);
          if (secondary) expect(result.secondary!.background).toBe(secondary);
        }
      }
    }
  });

  it("picks a readable text colour on the primary colour when none is chosen", () => {
    expect(colors("#7c3aed").primaryForeground).toBe(pickTextColor("#7c3aed"));
    expect(colors("#ffc225").primaryForeground).toBe(pickTextColor("#ffc225"));
  });

  it("has no primary colours without a primary colour", () => {
    expect(colors(null)).toEqual({ primary: null, primaryForeground: null, secondary: null, background: null });
  });
});

describe("brandingColors with a secondary colour", () => {
  it("uses it as the background, with dark text on a light one and light text on a dark one", () => {
    expect(colors(null, null, "#fff7e0").secondary).toMatchObject({ background: "#fff7e0", foreground: DARK_TEXT_COLOR });
    expect(colors(null, null, "#1e1b4b").secondary).toMatchObject({ background: "#1e1b4b", foreground: LIGHT_TEXT_COLOR });
  });

  it("keeps the page's own text readable on any background", () => {
    for (let value = 0; value <= 255; value += 17) {
      const hex = value.toString(16).padStart(2, "0");
      for (const background of [`#${hex}${hex}${hex}`, `#${hex}0000`, `#00${hex}00`, `#0000${hex}`, `#ff${hex}00`]) {
        const { secondary } = colors(null, null, background);
        expect(contrastRatio(secondary!.foreground, background)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
        expect(contrastRatio(secondary!.mutedForeground, background)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
      }
    }
  });

  it("softens secondary text where that stays readable", () => {
    const { secondary } = colors(null, null, "#ffffff");
    expect(secondary!.mutedForeground).not.toBe(secondary!.foreground);
  });
});

describe("primaryOnPageContrast", () => {
  it("includes the secondary colour when set", () => {
    expect(primaryOnPageContrast("#ffc225", "#fff7e0")).toBeCloseTo(contrastRatio("#ffc225", "#fff7e0"), 5);
    expect(primaryOnPageContrast("#1e3a8a", "#dbeafe")).toBeCloseTo(contrastRatio("#1e3a8a", DARK_PAGE_BACKGROUND), 5);
  });

  it("takes the worse of both themes' surfaces without one", () => {
    expect(primaryOnPageContrast("#1e3a8a", null)).toBeCloseTo(contrastRatio("#1e3a8a", DARK_PAGE_BACKGROUND), 5);
    expect(primaryOnPageContrast("#ffc225", null)).toBeCloseTo(contrastRatio("#ffc225", LIGHT_PAGE_BACKGROUND), 5);
  });
});

describe("isBrandingCornerRadius", () => {
  it.each([0, 1, 10, 24])("accepts %p", (value) => {
    expect(isBrandingCornerRadius(value)).toBe(true);
  });

  it.each([-1, 25, 2.5, "10", null, undefined, Number.NaN])("refuses %p", (value) => {
    expect(isBrandingCornerRadius(value)).toBe(false);
  });

  it("covers 0 to 24 pixels", () => {
    expect([BRANDING_CORNER_RADIUS_MIN, BRANDING_CORNER_RADIUS_MAX]).toEqual([0, 24]);
  });
});

describe("cornerRadiusValues", () => {
  it("gives exactly the theme's corners at its own 8 pixels", () => {
    expect(cornerRadiusValues(8)).toEqual({ rounded: 4, xs: 4, sm: 4, md: 8, lg: 8, xl: 12, "2xl": 12, "3xl": 12 });
  });

  it("is square everywhere at 0", () => {
    expect(Object.values(cornerRadiusValues(0)).every((value) => value === 0)).toBe(true);
  });

  it("scales up in proportion", () => {
    expect(cornerRadiusValues(24)).toEqual({ rounded: 12, xs: 12, sm: 12, md: 24, lg: 24, xl: 36, "2xl": 36, "3xl": 36 });
  });
});

describe("branding fonts", () => {
  it("has unique ids and names", () => {
    expect(new Set(BRANDING_FONT_IDS).size).toBe(BRANDING_FONTS.length);
    expect(new Set(BRANDING_FONTS.map((font) => font.family)).size).toBe(BRANDING_FONTS.length);
  });

  it("accepts the ids on the list only", () => {
    expect(isBrandingFontId("inter")).toBe(true);
    for (const value of ["Inter", "comic-sans", "", null, 3]) {
      expect(isBrandingFontId(value)).toBe(false);
    }
  });

  it("puts the font first, then system fonts of the same kind", () => {
    expect(brandingFontStack("inter")).toMatch(/^"Inter Variable", ui-sans-serif,.*sans-serif$/);
    expect(brandingFontStack("lora")).toMatch(/^"Lora Variable", ui-serif,.*serif$/);
  });

  it("names each font exactly as its package registers it", async () => {
    const { readFile } = await import("node:fs/promises");
    const { createRequire } = await import("node:module");
    const require = createRequire(import.meta.url);
    for (const font of BRANDING_FONTS) {
      const css = await readFile(require.resolve(`@fontsource-variable/${font.id}/wght.css`), "utf-8");
      expect(css).toContain(`font-family: '${font.family}'`);
    }
  });
});

describe("brandingColors with a text colour on the secondary colour", () => {
  it("uses the team's text colour exactly, with a softer shade that stays readable", () => {
    const { secondary } = brandingColors({
      primaryColor: null,
      primaryTextColor: null,
      secondaryColor: "#1e1b4b",
      secondaryTextColor: "#fde68a",
    });
    expect(secondary!.foreground).toBe("#fde68a");
    expect(secondary!.mutedForeground).not.toBe("#fde68a");
    expect(contrastRatio(secondary!.mutedForeground, "#1e1b4b")).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  });

  it("does not soften a text colour that already contrasts too little", () => {
    const { secondary } = brandingColors({
      primaryColor: null,
      primaryTextColor: null,
      secondaryColor: "#ffffff",
      secondaryTextColor: "#cccccc",
    });
    expect(secondary).toMatchObject({ foreground: "#cccccc", mutedForeground: "#cccccc" });
  });
});

describe("brandingColors with a background colour", () => {
  it("picks readable text on it, or uses the team's own", () => {
    expect(brandingColors({ primaryColor: null, primaryTextColor: null, secondaryColor: null, backgroundColor: "#111827" }).background)
      .toMatchObject({ background: "#111827", foreground: LIGHT_TEXT_COLOR });
    expect(
      brandingColors({
        primaryColor: null,
        primaryTextColor: null,
        secondaryColor: null,
        backgroundColor: "#111827",
        backgroundTextColor: "#fde68a",
      }).background
    ).toMatchObject({ foreground: "#fde68a" });
  });
});

describe("primaryOnPageContrast with a background colour", () => {
  it("compares with the background colour instead of the theme's surfaces", () => {
    expect(primaryOnPageContrast("#1e3a8a", null, "#fffdf7")).toBeCloseTo(contrastRatio("#1e3a8a", "#fffdf7"), 5);
  });
});
