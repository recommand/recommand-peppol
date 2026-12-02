/**
 * The URL a company representative is sent back to once a verification is done,
 * so they land in the partner's own app instead of on our status page. Kept free
 * of server code so the API and the status page apply the same rules.
 *
 * Only an authenticated caller of the team can set it, so it is validated rather
 * than checked against a list of allowed origins: it must be an absolute `https`
 * URL without credentials, which rules out `javascript:` and `data:` URLs and
 * links that pretend to be another site. The status page also shows its host, so
 * the representative sees where they are going.
 */

export const RETURN_URL_MAX_LENGTH = 2048;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export type ReturnUrlCheck = { ok: true; url: string } | { ok: false; reason: string };

/**
 * Checks a return URL and gives it back normalised. `http` is accepted only for a
 * local address, and only where `allowLocalHttp` says so: for playground teams,
 * which develop against a local app.
 */
export function checkReturnUrl(value: string, options: { allowLocalHttp: boolean }): ReturnUrlCheck {
  if (value.length > RETURN_URL_MAX_LENGTH) {
    return { ok: false, reason: `The return URL is longer than ${RETURN_URL_MAX_LENGTH} characters.` };
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, reason: "The return URL must be an absolute URL, such as https://app.example.com/onboarding." };
  }
  const isLocalHttp = url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !(isLocalHttp && options.allowLocalHttp)) {
    return {
      ok: false,
      reason: isLocalHttp
        ? "A return URL on http://localhost is only accepted for playground teams. Use https."
        : "The return URL must use https.",
    };
  }
  if (url.username || url.password) {
    return { ok: false, reason: "The return URL must not contain a username or password." };
  }
  return { ok: true, url: url.toString() };
}

/** The statuses a representative can be returned with. */
export type ReturnStatus = "verified" | "rejected" | "error" | "inReview";

/**
 * The return URL with the outcome added as `verification_id` and `status` query
 * parameters, keeping the parameters and fragment it already has. The parameters
 * are a convenience for the partner's app; the `company.verification` webhook is
 * the result to rely on, since a visitor can edit a URL.
 */
export function returnUrlWithOutcome(returnUrl: string, outcome: { verificationId: string; status: ReturnStatus }): string {
  const url = new URL(returnUrl);
  url.searchParams.set("verification_id", outcome.verificationId);
  url.searchParams.set("status", outcome.status);
  return url.toString();
}

/** The host shown to the representative, such as `app.example.com`. */
export function returnUrlHost(returnUrl: string): string {
  return new URL(returnUrl).host;
}
