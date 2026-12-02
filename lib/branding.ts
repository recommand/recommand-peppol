/**
 * The rules for a team's branding: the name, logo and colours its customers see
 * instead of Recommand's in the flows we run for the team, such as company
 * verification. Kept free of server code so the dashboard and the public pages
 * apply the same rules as the API.
 */

export const BRANDING_DISPLAY_NAME_MAX_LENGTH = 100;

export const BRANDING_LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"] as const;
export const BRANDING_LOGO_MAX_BYTES = 2 * 1024 * 1024;

const HEX_COLOR = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** The text colours picked automatically, for a light and a dark primary colour. */
export const DARK_TEXT_COLOR = "#0f172a";
export const LIGHT_TEXT_COLOR = "#ffffff";

/**
 * A colour as `#rrggbb` in lower case, or null when it is not a hex colour. Accepts
 * the three-digit form and a missing `#`, as people type them.
 */
export function normalizeHexColor(value: string): string | null {
  const match = HEX_COLOR.exec(value.trim());
  if (!match) {
    return null;
  }
  const digits = match[1].toLowerCase();
  const full = digits.length === 3 ? digits.split("").map((digit) => digit + digit).join("") : digits;
  return `#${full}`;
}

function channel(value: number): number {
  const srgb = value / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

/** The relative luminance of a `#rrggbb` colour, as WCAG 2 defines it. */
export function relativeLuminance(hex: string): number {
  const normalized = normalizeHexColor(hex);
  if (!normalized) {
    throw new Error(`Not a hex colour: ${hex}`);
  }
  const red = parseInt(normalized.slice(1, 3), 16);
  const green = parseInt(normalized.slice(3, 5), 16);
  const blue = parseInt(normalized.slice(5, 7), 16);
  return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue);
}

/** The WCAG 2 contrast ratio between two colours, from 1 to 21. */
export function contrastRatio(first: string, second: string): number {
  const [lighter, darker] = [relativeLuminance(first), relativeLuminance(second)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

/** The text colour, dark or light, that reads best on the given background. */
export function pickTextColor(background: string): string {
  return contrastRatio(background, DARK_TEXT_COLOR) >= contrastRatio(background, LIGHT_TEXT_COLOR)
    ? DARK_TEXT_COLOR
    : LIGHT_TEXT_COLOR;
}

/**
 * The text colour to use on the primary colour: the team's own choice when it set
 * one, otherwise the dark or light one that reads best.
 */
export function effectiveTextColor(primaryColor: string, textColor: string | null): string {
  return textColor ?? pickTextColor(primaryColor);
}
