import { teamBranding } from "@peppol/db/schema";
import { db } from "@recommand/db";
import { deleteFile, isS3Enabled, presignUrl, uploadFile } from "@core/lib/s3";
import { compressImage } from "@core/lib/image";
import { eq } from "drizzle-orm";
import {
  effectiveTextColor,
  isBrandingCornerRadius,
  isBrandingFontId,
  type BrandingFontId,
  type PublicBranding,
} from "@peppol/lib/branding";
import { checkPeppolEntitlementForTeamId, PEPPOL_ENTITLEMENTS } from "@peppol/lib/entitlements";

export type BrandingSettings = {
  displayName: string | null;
  primaryColor: string | null;
  primaryTextColor: string | null;
  /** The secondary surfaces, such as the summary beside the verification form. */
  secondaryColor: string | null;
  /** The text colour on the secondary colour; null picks one for contrast. */
  secondaryTextColor: string | null;
  /** The page's own surfaces, such as the form, cards, the top bar and the footer. */
  backgroundColor: string | null;
  /** The text colour on the background colour; null picks one for contrast. */
  backgroundTextColor: string | null;
  /** How rounded buttons, inputs and cards are, in pixels; null for the theme's own. */
  cornerRadius: number | null;
  /** One of the fonts in `BRANDING_FONTS`; null for the theme's own. */
  fontFamily: BrandingFontId | null;
  /** Where the team's customers can ask questions; null shows Recommand's support. */
  supportEmail: string | null;
};

export type TeamBranding = BrandingSettings & {
  /** A presigned URL for the logo, or null without one or without file storage. */
  logoUrl: string | null;
  /** The text colour used on the primary colour: the team's own, or the one picked for it. */
  effectivePrimaryTextColor: string | null;
};

const LOGO_URL_EXPIRY_SECONDS = 7 * 24 * 60 * 60;

// A logo is usually a wordmark, so it may be wider than it is high.
const LOGO_MAX_WIDTH = 1024;
const LOGO_MAX_HEIGHT = 256;

/** Whether logos can be stored: they need file storage. */
export function isBrandingLogoEnabled(): boolean {
  return isS3Enabled();
}

function logoKey(teamId: string, ext: string): string {
  return `teams/${teamId}/branding/logo.${ext}`;
}

function toBranding(row: typeof teamBranding.$inferSelect | undefined): TeamBranding {
  const primaryColor = row?.primaryColor ?? null;
  const primaryTextColor = row?.primaryTextColor ?? null;
  return {
    displayName: row?.displayName ?? null,
    primaryColor,
    primaryTextColor,
    secondaryColor: row?.secondaryColor ?? null,
    secondaryTextColor: row?.secondaryColor ? row.secondaryTextColor ?? null : null,
    backgroundColor: row?.backgroundColor ?? null,
    backgroundTextColor: row?.backgroundColor ? row.backgroundTextColor ?? null : null,
    cornerRadius: isBrandingCornerRadius(row?.cornerRadius) ? row.cornerRadius : null,
    fontFamily: isBrandingFontId(row?.fontFamily) ? row.fontFamily : null,
    supportEmail: row?.supportEmail ?? null,
    logoUrl:
      row?.logoKey && isBrandingLogoEnabled()
        ? presignUrl(row.logoKey, { expiresIn: LOGO_URL_EXPIRY_SECONDS })
        : null,
    effectivePrimaryTextColor: primaryColor ? effectiveTextColor(primaryColor, primaryTextColor) : null,
  };
}

async function getRow(teamId: string) {
  const [row] = await db
    .select()
    .from(teamBranding)
    .where(eq(teamBranding.teamId, teamId))
    .limit(1);
  return row;
}

/** The team's saved branding. Every field is null when the team has none. */
export async function getTeamBranding(teamId: string): Promise<TeamBranding> {
  return toBranding(await getRow(teamId));
}

/** Replaces the team's name and colours. The logo is changed on its own. */
export async function saveTeamBranding(
  teamId: string,
  settings: BrandingSettings
): Promise<TeamBranding> {
  const values = {
    displayName: settings.displayName,
    primaryColor: settings.primaryColor,
    // A text colour only means something on a primary colour.
    primaryTextColor: settings.primaryColor ? settings.primaryTextColor : null,
    secondaryColor: settings.secondaryColor,
    // Likewise, on a secondary colour.
    secondaryTextColor: settings.secondaryColor ? settings.secondaryTextColor : null,
    backgroundColor: settings.backgroundColor,
    backgroundTextColor: settings.backgroundColor ? settings.backgroundTextColor : null,
    cornerRadius: settings.cornerRadius,
    fontFamily: settings.fontFamily,
    supportEmail: settings.supportEmail,
  };
  const [row] = await db
    .insert(teamBranding)
    .values({ teamId, ...values })
    .onConflictDoUpdate({ target: teamBranding.teamId, set: values })
    .returning();
  return toBranding(row);
}

/**
 * Stores a new logo for the team and removes the previous one. Raster images are
 * resized and converted to WebP; SVG is stored as it is.
 */
export async function saveTeamBrandingLogo(
  teamId: string,
  file: { data: ArrayBuffer; type: string }
): Promise<TeamBranding> {
  let data: ArrayBuffer | Buffer = file.data;
  let type = file.type;
  let ext = "svg";
  if (file.type !== "image/svg+xml") {
    const compressed = await compressImage(new Uint8Array(file.data), {
      maxWidth: LOGO_MAX_WIDTH,
      maxHeight: LOGO_MAX_HEIGHT,
    });
    data = compressed.data;
    type = compressed.type;
    ext = compressed.ext;
  }

  const previous = await getRow(teamId);
  const key = logoKey(teamId, ext);
  await uploadFile(key, data, { type });

  const [row] = await db
    .insert(teamBranding)
    .values({ teamId, logoKey: key })
    .onConflictDoUpdate({ target: teamBranding.teamId, set: { logoKey: key } })
    .returning();

  // The new logo may have been written over the old key, which must then stay.
  if (previous?.logoKey && previous.logoKey !== key) {
    await deleteFile(previous.logoKey).catch((error) => {
      console.error(`Failed to delete the previous branding logo of team ${teamId}:`, error);
    });
  }
  return toBranding(row);
}

/** Removes the team's logo, if it has one. */
export async function removeTeamBrandingLogo(teamId: string): Promise<TeamBranding> {
  const previous = await getRow(teamId);
  if (!previous?.logoKey) {
    return toBranding(previous);
  }
  const [row] = await db
    .update(teamBranding)
    .set({ logoKey: null })
    .where(eq(teamBranding.teamId, teamId))
    .returning();
  await deleteFile(previous.logoKey).catch((error) => {
    console.error(`Failed to delete the branding logo of team ${teamId}:`, error);
  });
  return toBranding(row);
}

/**
 * The branding a public page shows for a team, or null to show the page as it is
 * without branding: when the team does not hold the branding entitlement, or has
 * not set anything. Saved branding is kept when the entitlement lapses, so it comes
 * back as it was when the entitlement does.
 *
 * A failure to look either up shows the page without branding rather than not at
 * all: branding is never what a page needs in order to work.
 */
export async function getPublicBranding(teamId: string): Promise<PublicBranding | null> {
  try {
    return await lookUpPublicBranding(teamId);
  } catch (error) {
    console.error(`Failed to look up the branding of team ${teamId}:`, error);
    return null;
  }
}

async function lookUpPublicBranding(teamId: string): Promise<PublicBranding | null> {
  const entitlement = await checkPeppolEntitlementForTeamId(teamId, PEPPOL_ENTITLEMENTS.BRANDING);
  if (!entitlement.allowed) {
    return null;
  }
  const branding = await getTeamBranding(teamId);
  if (
    !branding.displayName &&
    !branding.logoUrl &&
    !branding.primaryColor &&
    !branding.secondaryColor &&
    !branding.backgroundColor &&
    branding.cornerRadius === null &&
    !branding.fontFamily &&
    !branding.supportEmail
  ) {
    return null;
  }
  return {
    displayName: branding.displayName,
    logoUrl: branding.logoUrl,
    primaryColor: branding.primaryColor,
    primaryTextColor: branding.primaryTextColor,
    secondaryColor: branding.secondaryColor,
    secondaryTextColor: branding.secondaryTextColor,
    backgroundColor: branding.backgroundColor,
    backgroundTextColor: branding.backgroundTextColor,
    cornerRadius: branding.cornerRadius,
    fontFamily: branding.fontFamily,
    supportEmail: branding.supportEmail,
  };
}
