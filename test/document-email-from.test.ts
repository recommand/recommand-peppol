import { describe, expect, it } from "bun:test";
import { documentEmailFrom } from "../data/email/send-email";

describe("who a document email is from", () => {
  it("is our sending address alone when the document names no issuer", () => {
    expect(documentEmailFrom(undefined)).toBe("noreply-documents@recommand.eu");
    expect(documentEmailFrom("  ")).toBe("noreply-documents@recommand.eu");
  });

  it("shows the issuer's name in quotes, so a comma in it is not read as a second address", () => {
    expect(documentEmailFrom("Doe, Jane")).toBe('"Doe, Jane" <noreply-documents@recommand.eu>');
    expect(documentEmailFrom("Acme <Sales>; @HQ")).toBe('"Acme <Sales>; @HQ" <noreply-documents@recommand.eu>');
  });

  it("escapes quotes and backslashes in the name", () => {
    expect(documentEmailFrom('The "Best" Shop \\ Co')).toBe(
      '"The \\"Best\\" Shop \\\\ Co" <noreply-documents@recommand.eu>'
    );
  });

  it("keeps line breaks and other control characters out of the header", () => {
    expect(documentEmailFrom("Acme\r\nBcc: someone@example.com\t")).toBe(
      '"Acme Bcc: someone@example.com" <noreply-documents@recommand.eu>'
    );
  });
});
