import { cn } from "@core/lib/utils";
import { useTranslation } from "@core/hooks/use-translation";
import {
  brandingColors,
  brandingFontStack,
  cornerRadiusValues,
  isBrandingCornerRadius,
  isBrandingFontId,
  normalizeHexColor,
  type BrandingFontId,
  type PublicBranding,
} from "@peppol/lib/branding";
import { loadBrandingFont } from "@peppol/components/branding-fonts";
import { useEffect, useId, type ReactNode } from "react";

/**
 * Applies a team's colours to everything inside it, by setting the theme's colour
 * variables for this element only, so whatever uses them inside follows without
 * changes.
 *
 * - Primary colour: buttons, icons and links get it exactly, as does the text
 *   colour on it. Picked colours are never darkened or lightened.
 * - Secondary colour: the background, in both themes, with the page's own text on
 *   it in a colour that reads well. Cards and outline buttons keep the theme's own
 *   background, so they also get the theme's own text colours back.
 * - Corners: every corner size the page uses, scaled from the team's corner size,
 *   so 0 is square everywhere. Round elements stay round.
 * - Font: one of the fixed fonts, loaded when needed, for all text inside,
 *   including inputs and buttons. System fonts show until it has loaded.
 *
 * Both the public pages and the dashboard preview use it, so the preview shows the
 * colours exactly as the pages do. Without colours it changes nothing.
 */
export function BrandingScope({
  primaryColor,
  primaryTextColor,
  secondaryColor,
  cornerRadius,
  fontFamily,
  className,
  children,
}: {
  primaryColor: string | null;
  primaryTextColor: string | null;
  secondaryColor: string | null;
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
  });
  const corners = isBrandingCornerRadius(cornerRadius) ? cornerRadiusValues(cornerRadius) : null;
  const font = isBrandingFontId(fontFamily) ? fontFamily : null;

  useEffect(() => {
    if (font) void loadBrandingFont(font);
  }, [font]);

  const selector = `[data-branding-scope="${scope}"]`;
  const surfaces = `${selector} .bg-card,${selector} .bg-background`;
  const darkSurfaces = `.dark ${selector} .bg-card,.dark ${selector} .bg-background`;

  // Only normalised `#rrggbb` values, whole pixel sizes in range and font stacks
  // from the fixed list reach these rules.
  const rules = [
    font && `${selector}{--font-sans:${brandingFontStack(font)};font-family:var(--font-sans);}`,
    corners &&
      `${selector}{--radius:${corners.lg}px;}` +
        (["rounded", "sm", "md", "lg", "xl", "2xl"] as const)
          .map((size) => `${selector} .${size === "rounded" ? "rounded" : `rounded-${size}`}{border-radius:${corners[size]}px;}`)
          .join("") +
        // Checkboxes use a fixed 4px, the theme's smallest corner.
        `${selector} .rounded-\\[4px\\]{border-radius:${corners.rounded}px;}`,
    colors.primary &&
      `${selector}{--primary:${colors.primary};--primary-foreground:${colors.primaryForeground};}`,
    colors.page &&
      `${selector}{background-color:${colors.page.background};color:${colors.page.foreground};--foreground:${colors.page.foreground};--muted-foreground:${colors.page.mutedForeground};}` +
        `${surfaces}{--foreground:var(--darkslate);--muted-foreground:var(--stone-dark);color:var(--foreground);}` +
        `${darkSurfaces}{--foreground:var(--sheet);--muted-foreground:var(--stone);}`,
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

/**
 * The frame of a public page that a team's customers see, such as company
 * verification. Without branding it is the plain full-screen page these pages
 * have always used. With branding, it shows the team's logo or name at the top,
 * applies its colours, and names Recommand at the bottom, since the flow is still
 * Recommand's and the customer may accept Recommand's terms in it.
 */
export function BrandedPage({
  branding,
  className,
  children,
}: {
  branding: PublicBranding | null | undefined;
  /** Padding around the content, such as `px-4 py-12`. */
  className?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();

  if (!branding) {
    return <div className={cn("min-h-svh flex items-center justify-center bg-muted/30", className)}>{children}</div>;
  }

  const name = branding.displayName;

  return (
    <BrandingScope
      primaryColor={branding.primaryColor}
      primaryTextColor={branding.primaryTextColor}
      secondaryColor={branding.secondaryColor}
      cornerRadius={branding.cornerRadius}
      fontFamily={branding.fontFamily}
      className="min-h-svh flex flex-col bg-muted/30"
    >
      {(branding.logoUrl || name) && (
        <header className="flex justify-center px-4 pt-10">
          {branding.logoUrl ? (
            <img src={branding.logoUrl} alt={name ?? ""} className="h-10 max-w-60 object-contain" />
          ) : (
            <span className="text-lg font-semibold tracking-tight">{name}</span>
          )}
        </header>
      )}
      <main className={cn("flex flex-1 items-center justify-center", className)}>{children}</main>
      <footer className="px-4 pb-6 text-center text-xs text-muted-foreground">{t`Powered by Recommand`}</footer>
    </BrandingScope>
  );
}
