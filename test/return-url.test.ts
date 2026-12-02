import { describe, expect, it } from "bun:test";
import { checkReturnUrl, returnUrlHost, returnUrlWithOutcome, RETURN_URL_MAX_LENGTH } from "../lib/return-url";

// The URL a representative is sent back to after verifying a company. Only a team's
// own authenticated callers set it, so it is validated rather than allow-listed.

const strict = { allowLocalHttp: false };
const playground = { allowLocalHttp: true };

describe("checking a return URL", () => {
  it("accepts an absolute https URL and normalises it", () => {
    expect(checkReturnUrl("https://App.Example.com/onboarding?step=2#done", strict)).toEqual({
      ok: true,
      url: "https://app.example.com/onboarding?step=2#done",
    });
  });

  it("refuses relative URLs and other schemes", () => {
    for (const value of ["/onboarding", "app.example.com", "javascript:alert(1)", "data:text/html,hi", "ftp://example.com", "http://app.example.com"]) {
      expect(checkReturnUrl(value, playground).ok).toBe(false);
    }
  });

  it("accepts http on a local address only for playground teams", () => {
    for (const value of ["http://localhost:3000/back", "http://127.0.0.1/back", "http://[::1]:8080/back"]) {
      expect(checkReturnUrl(value, playground).ok).toBe(true);
      expect(checkReturnUrl(value, strict)).toEqual({
        ok: false,
        reason: "A return URL on http://localhost is only accepted for playground teams. Use https.",
      });
    }
    expect(checkReturnUrl("https://localhost/back", strict).ok).toBe(true);
  });

  it("refuses a URL with a username or password", () => {
    expect(checkReturnUrl("https://app.example.com@evil.example/", strict)).toEqual({
      ok: false,
      reason: "The return URL must not contain a username or password.",
    });
  });

  it("refuses a URL that is too long", () => {
    const value = `https://app.example.com/${"a".repeat(RETURN_URL_MAX_LENGTH)}`;
    expect(checkReturnUrl(value, strict).ok).toBe(false);
  });
});

describe("returning with the outcome", () => {
  it("adds the session and status, keeping existing parameters and the fragment", () => {
    expect(returnUrlWithOutcome("https://app.example.com/back?step=2&status=old#top", { verificationId: "cvl_1", status: "verified" }))
      .toBe("https://app.example.com/back?step=2&status=verified&verification_id=cvl_1#top");
  });

  it("shows the host with its port", () => {
    expect(returnUrlHost("https://app.example.com/back")).toBe("app.example.com");
    expect(returnUrlHost("http://localhost:3000/back")).toBe("localhost:3000");
  });
});
