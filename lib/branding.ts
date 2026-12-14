/**
 * The rules for a team's branding: the name, logo and colours its customers see
 * instead of Recommand's in the flows we run for the team, such as company
 * verification. Kept free of server code so the dashboard and the public pages
 * apply the same rules as the API.
 */

export const BRANDING_DISPLAY_NAME_MAX_LENGTH = 100;

export const BRANDING_LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"] as const;
export const BRANDING_LOGO_MAX_BYTES = 2 * 1024 * 1024;

/**
 * How rounded the corners of buttons, inputs and cards are, in pixels: the
 * theme's `--radius`, from which it derives its smaller and larger corners.
 * Without one, the theme's own rounding is used. The range keeps cards and
 * controls in proportion.
 */
export const BRANDING_CORNER_RADIUS_MIN = 0;
export const BRANDING_CORNER_RADIUS_MAX = 24;
/** The theme's own `--radius` (8px), shown when a team has not set one. */
export const DEFAULT_CORNER_RADIUS = 8;

export function isBrandingCornerRadius(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= BRANDING_CORNER_RADIUS_MIN &&
    value <= BRANDING_CORNER_RADIUS_MAX
  );
}

export const CORNER_SIZES = ["rounded", "xs", "sm", "md", "lg", "xl", "2xl", "3xl"] as const;
export type CornerSize = (typeof CORNER_SIZES)[number];

/**
 * The theme's corner sizes for a team's corner size, in pixels, keyed by the class
 * that uses them (`rounded`, `rounded-sm` and so on). The theme fixes them in pixels
 * (4, 8 and 12 around its own 8), which would leave cards rounded at a corner size
 * of 0. These scale with the team's corner size instead, in the theme's own
 * proportions, so 8 gives exactly the theme's corners and 0 gives square ones
 * everywhere. Round elements (`rounded-full`) stay round.
 */
export function cornerRadiusValues(pixels: number): Record<CornerSize, number> {
  const scale = (factor: number) => Math.round(pixels * factor);
  return {
    rounded: scale(0.5),
    xs: scale(0.5),
    sm: scale(0.5),
    md: pixels,
    lg: pixels,
    xl: scale(1.5),
    "2xl": scale(1.5),
    "3xl": scale(1.5),
  };
}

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

/**
 * The fonts a team can choose from. A fixed list rather than uploads: every font is
 * under the SIL Open Font License 1.1, which allows embedding it in web pages, and is
 * served from our own origin (through the `@fontsource-variable` packages) instead of
 * a third-party font service, so visitors' addresses are not shared with one. Each is
 * a variable font, so one file covers every weight the pages use.
 */
export const BRANDING_FONTS = [
  { id: "inter", name: "Inter", family: "Inter Variable", category: "sans-serif" },
  { id: "roboto", name: "Roboto", family: "Roboto Variable", category: "sans-serif" },
  { id: "open-sans", name: "Open Sans", family: "Open Sans Variable", category: "sans-serif" },
  { id: "source-sans-3", name: "Source Sans 3", family: "Source Sans 3 Variable", category: "sans-serif" },
  { id: "montserrat", name: "Montserrat", family: "Montserrat Variable", category: "sans-serif" },
  { id: "dm-sans", name: "DM Sans", family: "DM Sans Variable", category: "sans-serif" },
  { id: "nunito", name: "Nunito", family: "Nunito Variable", category: "sans-serif" },
  { id: "work-sans", name: "Work Sans", family: "Work Sans Variable", category: "sans-serif" },
  { id: "manrope", name: "Manrope", family: "Manrope Variable", category: "sans-serif" },
  { id: "plus-jakarta-sans", name: "Plus Jakarta Sans", family: "Plus Jakarta Sans Variable", category: "sans-serif" },
  { id: "figtree", name: "Figtree", family: "Figtree Variable", category: "sans-serif" },
  { id: "lora", name: "Lora", family: "Lora Variable", category: "serif" },
  { id: "source-serif-4", name: "Source Serif 4", family: "Source Serif 4 Variable", category: "serif" },
  { id: "merriweather", name: "Merriweather", family: "Merriweather Variable", category: "serif" },
] as const;

export type BrandingFontId = (typeof BRANDING_FONTS)[number]["id"];
export const BRANDING_FONT_IDS = BRANDING_FONTS.map((font) => font.id) as [BrandingFontId, ...BrandingFontId[]];

export function isBrandingFontId(value: unknown): value is BrandingFontId {
  return typeof value === "string" && (BRANDING_FONT_IDS as readonly string[]).includes(value);
}

/**
 * The CSS `font-family` for a font: the font itself, then system fonts of the same
 * kind, so text shows straight away and stays readable if the font cannot load.
 */
export function brandingFontStack(id: BrandingFontId): string {
  const font = BRANDING_FONTS.find((candidate) => candidate.id === id)!;
  const fallback =
    font.category === "serif"
      ? 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif'
      : 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  return `"${font.family}", ${fallback}`;
}

/**
 * The branding a team shows its customers, as a public page receives it: only for a
 * team that holds the branding entitlement and has set something.
 */
export type PublicBranding = {
  displayName: string | null;
  logoUrl: string | null;
  primaryColor: string | null;
  primaryTextColor: string | null;
  secondaryColor: string | null;
  secondaryTextColor: string | null;
  backgroundColor: string | null;
  backgroundTextColor: string | null;
  /** In pixels. */
  cornerRadius: number | null;
  fontFamily: BrandingFontId | null;
  /** Where the team's customers can ask questions, instead of Recommand's support. */
  supportEmail: string | null;
};

/**
 * The surfaces of the light and dark theme (`--background`), as hex: cards, the
 * header and footer, and the form, where the buttons sit.
 */
export const LIGHT_PAGE_BACKGROUND = "#ffffff";
export const DARK_PAGE_BACKGROUND = "#131716";

/**
 * The theme's own text colours on its surfaces (`--foreground` and
 * `--muted-foreground`), restored on cards inside a secondary surface.
 */
export const THEME_TEXT_COLORS = {
  light: { foreground: "#0b0e0c", mutedForeground: "#5e6b64" },
  dark: { foreground: "#ecf1ee", mutedForeground: "#808d86" },
} as const;

/** WCAG AA for normal text. */
export const MIN_TEXT_CONTRAST = 4.5;
/** WCAG non-text contrast, for buttons, icons and links against their background. */
export const MIN_NON_TEXT_CONTRAST = 3;

/** Mixes a colour with another in sRGB; `amount` 0 keeps `from`, 1 gives `to`. */
export function mixHexColors(from: string, to: string, amount: number): string {
  const a = normalizeHexColor(from);
  const b = normalizeHexColor(to);
  if (!a || !b) {
    throw new Error(`Not a hex colour: ${!a ? from : to}`);
  }
  const channelAt = (hex: string, index: number) => parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16);
  return `#${[0, 1, 2]
    .map((index) => Math.round(channelAt(a, index) + (channelAt(b, index) - channelAt(a, index)) * amount))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("")}`;
}

export type BrandingColors = {
  /** The team's primary colour, exactly as set, for buttons, icons and links. */
  primary: string | null;
  /** The text colour on the primary colour: the team's own, or one picked for contrast. */
  primaryForeground: string | null;
  /**
   * The secondary surfaces in both themes (the summary beside the form, the ground
   * of the status pages, notes), with the text colours on them, when the team set a
   * secondary colour. Cards, the form, the header and the footer keep the theme's
   * own surface and text colours.
   */
  secondary: { background: string; foreground: string; mutedForeground: string } | null;
  /**
   * The page's own surfaces in both themes (the form, cards, the top bar and the
   * footer), with the text colours on them, when the team set a background colour.
   */
  background: { background: string; foreground: string; mutedForeground: string } | null;
};

/**
 * The text colours on a secondary background: the dark or light one that reads
 * best for regular text, and a softer one for secondary text that still meets AA,
 * falling back to the regular one where no softer shade does. These are not
 * colours the team picks; they only make the page's own text readable on its
 * background.
 *
 * On a few mid-tones neither the usual dark text nor white reaches AA, so pure
 * black is used there instead. Black or white reaches at least 4.58:1 on any
 * colour, so page text always meets AA.
 */
function pageTextColors(background: string): { foreground: string; mutedForeground: string } {
  const picked = pickTextColor(background);
  const foreground =
    contrastRatio(picked, background) >= MIN_TEXT_CONTRAST
      ? picked
      : contrastRatio("#000000", background) >= contrastRatio("#ffffff", background)
        ? "#000000"
        : "#ffffff";
  for (const amount of [0.4, 0.3, 0.2]) {
    const muted = mixHexColors(foreground, background, amount);
    if (contrastRatio(muted, background) >= MIN_TEXT_CONTRAST) {
      return { foreground, mutedForeground: muted };
    }
  }
  return { foreground, mutedForeground: foreground };
}

/**
 * The colours a branded page uses. The team's colours are used exactly as set,
 * in both themes, everywhere: the primary colour for buttons, icons, links and the
 * progress of the steps, the text colour on it, and the secondary colour for the
 * secondary surfaces. They are never darkened or lightened; the dashboard warns
 * where they contrast too little instead. Only the text on a secondary surface gets
 * a dark or light colour that reads well, unless the team set one.
 */
export function brandingColors({
  primaryColor,
  primaryTextColor,
  secondaryColor,
  secondaryTextColor = null,
  backgroundColor = null,
  backgroundTextColor = null,
}: {
  primaryColor: string | null;
  primaryTextColor: string | null;
  secondaryColor: string | null;
  secondaryTextColor?: string | null;
  backgroundColor?: string | null;
  backgroundTextColor?: string | null;
}): BrandingColors {
  return {
    primary: primaryColor,
    primaryForeground: primaryColor ? effectiveTextColor(primaryColor, primaryTextColor) : null,
    secondary: secondaryColor
      ? { background: secondaryColor, ...secondaryTextColors(secondaryColor, secondaryTextColor) }
      : null,
    background: backgroundColor
      ? { background: backgroundColor, ...secondaryTextColors(backgroundColor, backgroundTextColor) }
      : null,
  };
}

/**
 * The text colours on the secondary or background colour: the team's own text
 * colour when it set one, with a softer shade of it for secondary text, otherwise
 * ones picked for contrast.
 */
function secondaryTextColors(
  background: string,
  textColor: string | null
): { foreground: string; mutedForeground: string } {
  if (!textColor) {
    return pageTextColors(background);
  }
  // The softer shade only where it stays as readable as the team's own colour
  // allows; a colour that is already hard to read is not made harder.
  for (const amount of [0.3, 0.2]) {
    const muted = mixHexColors(textColor, background, amount);
    if (contrastRatio(muted, background) >= Math.min(MIN_TEXT_CONTRAST, contrastRatio(textColor, background))) {
      return { foreground: textColor, mutedForeground: muted };
    }
  }
  return { foreground: textColor, mutedForeground: textColor };
}

/**
 * How far the primary colour stands out from what it is shown on: the background
 * colour when set, otherwise the theme's surface in both themes, where the buttons
 * are; and the secondary colour when set, where links are. The worst of these.
 */
export function primaryOnPageContrast(
  primaryColor: string,
  secondaryColor: string | null,
  backgroundColor: string | null = null
): number {
  const surfaces = backgroundColor ? [backgroundColor] : [LIGHT_PAGE_BACKGROUND, DARK_PAGE_BACKGROUND];
  return Math.min(
    ...surfaces.map((surface) => contrastRatio(primaryColor, surface)),
    ...(secondaryColor ? [contrastRatio(primaryColor, secondaryColor)] : [])
  );
}
