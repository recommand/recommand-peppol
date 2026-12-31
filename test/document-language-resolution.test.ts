import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from "bun:test";

process.env.DATABASE_URL ??= "postgres://openapi-test/openapi-test";
const teams = await import("@core/data/teams");
const { resolveDocumentLanguage } = await import("@peppol/data/document-language");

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
