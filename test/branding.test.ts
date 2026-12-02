import { describe, expect, it } from "bun:test";
import {
  DARK_TEXT_COLOR,
  LIGHT_TEXT_COLOR,
  contrastRatio,
  effectiveTextColor,
  normalizeHexColor,
  pickTextColor,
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
