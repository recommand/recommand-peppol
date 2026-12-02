import { teamBranding } from "@peppol/db/schema";
import { db } from "@recommand/db";
import { deleteFile, isS3Enabled, presignUrl, uploadFile } from "@core/lib/s3";
import { compressImage } from "@core/lib/image";
import { eq } from "drizzle-orm";
import { effectiveTextColor } from "@peppol/lib/branding";

export type BrandingSettings = {
  displayName: string | null;
  primaryColor: string | null;
  primaryTextColor: string | null;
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
