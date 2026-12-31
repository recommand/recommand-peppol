import { describe, expect, it } from "bun:test";
import { documentEmailContent, storedEmailContent } from "@peppol/data/deliveries/email-content";

describe("the email content kept with a document", () => {
  it("keeps what the send asked for, whether the email went out straight away or on failure", () => {
    for (const when of ["always", "on_peppol_failure"] as const) {
      expect(documentEmailContent({ when, to: ["a@example.com"], subject: "Invoice 1", htmlBody: "<p>Hi</p>", replyTo: "b@example.com" } as never))
        .toEqual({ subject: "Invoice 1", htmlBody: "<p>Hi</p>", replyTo: "b@example.com" });
    }
    expect(documentEmailContent({ subject: undefined })).toEqual({});
    expect(documentEmailContent(null)).toBeNull();
  });

  it("falls back to a waiting fallback's email for a document sent before it was kept", () => {
    expect(storedEmailContent({ emailContent: { subject: "Kept" }, emailFallback: { to: ["a@example.com"], subject: "Fallback" } }))
      .toEqual({ subject: "Kept" });
    expect(storedEmailContent({ emailContent: null, emailFallback: { to: ["a@example.com"], subject: "Fallback", startedAt: "x" } }))
      .toEqual({ subject: "Fallback" });
    expect(storedEmailContent({ emailContent: null, emailFallback: null })).toBeNull();
  });
});
