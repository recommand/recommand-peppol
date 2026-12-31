import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from "bun:test";
import type { DocumentLanguage } from "@peppol/utils/document-language";
import type { StoredDocumentType } from "@peppol/utils/type-repository/document-types/types";

process.env.DATABASE_URL ??= "postgres://openapi-test/openapi-test";
const teams = await import("@core/data/teams");
const mail = await import("@core/lib/email");
const { resolveDocumentLanguage } = await import("@peppol/data/document-language");
const { sendDocumentEmail } = await import("@peppol/data/email/send-email");

describe("the language a document renders in", () => {
  let teamLanguage: Mock<typeof teams.getTeamLanguage>;

  beforeEach(() => {
    teamLanguage = spyOn(teams, "getTeamLanguage").mockResolvedValue("fr");
  });
  afterEach(() => teamLanguage.mockRestore());

  it("is the one asked for, else the one it was sent in, else the team's", async () => {
    expect(await resolveDocumentLanguage({ requested: "de", stored: "nl", teamId: "team_1" })).toBe("de");
    expect(await resolveDocumentLanguage({ stored: "nl", teamId: "team_1" })).toBe("nl");
    expect(teamLanguage).not.toHaveBeenCalled();
    expect(await resolveDocumentLanguage({ stored: null, teamId: "team_1" })).toBe("fr");
  });

  it("is English when the team's language has no translations or can't be read", async () => {
    teamLanguage.mockResolvedValueOnce("es");
    expect(await resolveDocumentLanguage({ teamId: "team_1" })).toBe("en");

    const logged = spyOn(console, "error").mockImplementation(() => {});
    teamLanguage.mockRejectedValueOnce(new Error("no connection"));
    expect(await resolveDocumentLanguage({ teamId: "team_1" })).toBe("en");
    logged.mockRestore();
  });
});

describe("the default email of a document", () => {
  const party = { street: "Kerkstraat 1", city: "Gent", postalZone: "9000", country: "BE" };
  const documents = {
    invoice: { invoiceNumber: "F-1", seller: { ...party, name: "Seller" }, buyer: { ...party, name: "Client" } },
    creditNote: { creditNoteNumber: "C-1", seller: { ...party, name: "Seller" }, buyer: { ...party, name: "Client" } },
  };

  async function sent(type: StoredDocumentType, language: DocumentLanguage, options: object = {}) {
    const send = spyOn(mail, "sendEmail").mockResolvedValue({ success: true, messageId: "m" });
    try {
      await sendDocumentEmail({
        to: "client@example.com",
        type,
        parsedDocument: (documents[type as keyof typeof documents] ?? null) as never,
        xmlDocument: null,
        language,
        ...options,
      });
      const { subject, email } = send.mock.calls[0]![0];
      return { subject, email };
    } finally {
      send.mockRestore();
    }
  }

  it("is written in the document's language", async () => {
    expect(await sent("invoice", "en")).toEqual({ subject: "Invoice F-1", email: "Dear Client, you can find your invoice attached." });
    expect(await sent("invoice", "nl")).toEqual({ subject: "Factuur F-1", email: "Beste Client, in bijlage vindt u uw factuur." });
    expect(await sent("creditNote", "fr")).toEqual({ subject: "Avoir C-1", email: "Bonjour Client, veuillez trouver votre avoir en pièce jointe." });
    expect(await sent("invoice", "de")).toEqual({ subject: "Rechnung F-1", email: "Guten Tag Client, im Anhang finden Sie Ihre Rechnung." });
  });

  it("leaves the sender's own subject and body alone", async () => {
    expect(await sent("invoice", "nl", { subject: "Your bill", htmlBody: "<p>Hi</p>" })).toEqual({ subject: "Your bill", email: "<p>Hi</p>" });
    expect(await sent("invoice", "nl", { htmlBody: "<p>Hi</p>" })).toEqual({ subject: "Factuur F-1", email: "<p>Hi</p>" });
  });

  it("does without a name or number when the document couldn't be read", async () => {
    expect(await sent("unknown", "nl")).toEqual({ subject: "Document", email: "Beste, in bijlage vindt u uw document." });
  });
});
