import {
  brandingColors,
  brandingFontStack,
  cornerRadiusValues,
  isBrandingCornerRadius,
  isBrandingFontId,
  normalizeHexColor,
  CORNER_SIZES,
  THEME_TEXT_COLORS,
  type BrandingFontId,
} from "@peppol/lib/branding";
import { loadBrandingFont } from "@peppol/components/branding-fonts";
import { useEffect, useId, type ReactNode } from "react";

/**
 * Applies a team's branding to everything inside it, by setting the theme's
 * variables for this element only, so whatever uses them inside follows without
 * changes.
 *
 * - Primary colour: buttons, icons, links, focus rings and the progress of the
 *   steps get it exactly, as does the text colour on it. Picked colours are never
 *   darkened or lightened.
 * - Secondary colour: the secondary surfaces (`bg-muted`: the summary beside the
 *   form, the ground of the status pages, notes), in both themes, with text on them
 *   in the team's text colour, or else one that reads well. Cards inside them keep the theme's own surface,
 *   so they also get the theme's own text colours back.
 * - Background colour: the page's own surfaces (`bg-background` and `bg-card`: the
 *   form, cards, the top bar and the footer), in both themes, with text on them in
 *   the team's text colour, or else one that reads well.
 * - Corners: every corner size the page uses, scaled from the team's corner size,
 *   so 0 is square everywhere. Round elements stay round.
 * - Font: one of the fixed fonts, loaded when needed, for all text inside,
 *   including inputs and buttons. System fonts show until it has loaded.
 *
 * Both the public pages and the dashboard preview use it, so the preview shows the
 * branding exactly as the pages do. Without branding it changes nothing.
 */
export function BrandingScope({
  primaryColor,
  primaryTextColor,
  secondaryColor,
  secondaryTextColor = null,
  backgroundColor = null,
  backgroundTextColor = null,
  cornerRadius,
  fontFamily,
  className,
  children,
}: {
  primaryColor: string | null;
  primaryTextColor: string | null;
  secondaryColor: string | null;
  /** Null picks a dark or light text colour for contrast. */
  secondaryTextColor?: string | null;
  backgroundColor?: string | null;
  /** Null picks a dark or light text colour for contrast. */
  backgroundTextColor?: string | null;
  /** In pixels. */
  cornerRadius: number | null;
  fontFamily: BrandingFontId | null;
  className?: string;
  children: ReactNode;
}) {
  const scope = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const normalize = (color: string | null) => (color ? normalizeHexColor(color) : null);
  const colors = brandingColors({
    primaryColor: normalize(primaryColor),
    primaryTextColor: normalize(primaryTextColor),
    secondaryColor: normalize(secondaryColor),
    secondaryTextColor: normalize(secondaryTextColor),
    backgroundColor: normalize(backgroundColor),
    backgroundTextColor: normalize(backgroundTextColor),
  });
  const corners = isBrandingCornerRadius(cornerRadius) ? cornerRadiusValues(cornerRadius) : null;
  const font = isBrandingFontId(fontFamily) ? fontFamily : null;

  useEffect(() => {
    if (font) void loadBrandingFont(font);
  }, [font]);

  const selector = `[data-branding-scope="${scope}"]`;
  // The frame itself is a secondary surface on pages with a muted ground.
  const secondaryParts = [`${selector}.bg-muted`, `${selector} .bg-muted`];
  const secondary = secondaryParts.join(",");
  const surfacesOnSecondary = secondaryParts.flatMap((part) => [`${part} .bg-card`, `${part} .bg-background`]).join(",");
  const background = colors.background;
  const dark = (rule: string) => rule.split(",").map((part) => `:where(.dark,[data-theme="dark"]) ${part}`).join(",");
  const themeText = (mode: "light" | "dark") =>
    `--foreground:${THEME_TEXT_COLORS[mode].foreground};--muted-foreground:${THEME_TEXT_COLORS[mode].mutedForeground};color:var(--foreground);`;

  // Only normalised `#rrggbb` values, whole pixel sizes in range and font stacks
  // from the fixed list reach these rules.
  const rules = [
    font && `${selector}{--font-sans:${brandingFontStack(font)};font-family:var(--font-sans);}`,
    corners &&
      CORNER_SIZES.map(
        (size) => `${selector} .${size === "rounded" ? "rounded" : `rounded-${size}`}{border-radius:${corners[size]}px;}`
      ).join("") +
        // Checkboxes use a fixed 4px, the theme's smallest corner.
        `${selector} .rounded-\\[4px\\]{border-radius:${corners.rounded}px;}`,
    colors.primary &&
      `${selector}{--primary:${colors.primary};--primary-foreground:${colors.primaryForeground};--ring:${colors.primary};--link:${colors.primary};--status-normal:${colors.primary};}`,
    // Text on the surfaces follows the background colour everywhere inside, so it
    // is set on the scope itself; secondary surfaces then set their own.
    background &&
      `${selector}{--background:${background.background};--card:${background.background};--popover:${background.background};--foreground:${background.foreground};--card-foreground:${background.foreground};--popover-foreground:${background.foreground};--muted-foreground:${background.mutedForeground};color:var(--foreground);}`,
    colors.secondary &&
      `${selector}{--muted:${colors.secondary.background};}` +
        `${secondary}{--foreground:${colors.secondary.foreground};--muted-foreground:${colors.secondary.mutedForeground};color:var(--foreground);}`,
    // A secondary surface without a secondary colour keeps the theme's muted
    // colour, so it gets the theme's text back from under the background's.
    background && !colors.secondary && `${secondary}{${themeText("light")}}${dark(secondary)}{${themeText("dark")}}`,
    // Surfaces on a secondary surface get the background's text, or the theme's.
    (colors.secondary || background) &&
      (background
        ? `${surfacesOnSecondary}{--foreground:${background.foreground};--muted-foreground:${background.mutedForeground};color:var(--foreground);}`
        : `${surfacesOnSecondary}{${themeText("light")}}${dark(surfacesOnSecondary)}{${themeText("dark")}}`),
  ]
    .filter(Boolean)
    .join("");

  return (
    <div data-branding-scope={scope} className={className}>
      {rules && <style>{rules}</style>}
      {children}
    </div>
  );
}
