import { checkReturnUrl } from "@peppol/lib/return-url";
import { getTeamExtension } from "@peppol/data/teams";
import { UserFacingError } from "@peppol/utils/util";

/**
 * Checks a return URL a team passes when starting a verification and gives it back
 * normalised, or undefined when it passes none. Playground teams may also return to
 * `http://localhost`, since they develop against a local app. An invalid URL is
 * refused with the reason, so the request fails before anything is created.
 */
export async function acceptReturnUrl(teamId: string, value: string | undefined): Promise<string | undefined> {
  if (value === undefined) {
    return undefined;
  }
  const isPlayground = (await getTeamExtension(teamId))?.isPlayground ?? false;
  const check = checkReturnUrl(value, { allowLocalHttp: isPlayground });
  if (!check.ok) {
    throw new UserFacingError(check.reason, { field: "returnUrl" });
  }
  return check.url;
}
