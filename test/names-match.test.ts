import { describe, expect, it } from "bun:test";
import { companyNamesMatch, namesMatch } from "@peppol/utils/names-match";

describe("matching a representative's name", () => {
  it("ignores case, accents and extra middle names", () => {
    expect(namesMatch("Inger Lise Strøm", "inger strøm")).toBe(true);
    expect(namesMatch("Jean-Pierre Dupont", "jean pierre DUPONT")).toBe(true);
    expect(namesMatch("Zoë Lefèvre", "Zoe Lefevre")).toBe(true);
  });

  it("matches Norwegian letters written without them", () => {
    expect(namesMatch("Bjørn Søreide", "Bjorn Soreide")).toBe(true);
    expect(namesMatch("Bjørn Søreide", "Bjoern Soereide")).toBe(true);
    expect(namesMatch("Åse Ødegård", "Ase Odegard")).toBe(true);
    expect(namesMatch("Åse Ødegård", "Aase Oedegaard")).toBe(true);
    expect(namesMatch("Kjæråsen", "Kjaerasen")).toBe(true);
  });

  it("still tells different people apart", () => {
    expect(namesMatch("Bjørn Søreide", "Bjarne Søreide")).toBe(false);
    expect(namesMatch("Ola Hansen", "Ola Hanssen")).toBe(false);
    expect(namesMatch("", "Ola Hansen")).toBe(false);
  });
});

describe("matching a company's name", () => {
  it("ignores case, punctuation and legal forms", () => {
    expect(companyNamesMatch("Acme B.V.", "ACME BV")).toBe(true);
    expect(companyNamesMatch("Acme", "Acme Besloten Vennootschap")).toBe(true);
    expect(companyNamesMatch("Stichting De Koornbeurs", "DE KOORNBEURS")).toBe(true);
    expect(companyNamesMatch("Bakkerij Lefèvre Comm. V.", "Bakkerij Lefevre")).toBe(true);
    expect(companyNamesMatch("Coöperatie Zuivel U.A.", "COOPERATIE ZUIVEL UA")).toBe(true);
  });

  it("reads & as en", () => {
    expect(companyNamesMatch("Jansen & Zonen V.O.F.", "Jansen en Zonen VOF")).toBe(true);
  });

  it("asks for the same words on both sides, not some of them", () => {
    expect(companyNamesMatch("Jansen B.V.", "Bakkerij Jansen B.V.")).toBe(false);
    expect(companyNamesMatch("Bakkerij Jansen B.V.", "Jansen B.V.")).toBe(false);
    expect(companyNamesMatch("Jansen en Zonen", "Jansen")).toBe(false);
  });

  it("keeps double vowels apart from single ones, as Dutch names have both", () => {
    expect(companyNamesMatch("Baas B.V.", "Bas B.V.")).toBe(false);
    expect(companyNamesMatch("De Boer", "De Bor")).toBe(false);
    expect(companyNamesMatch("Bjørn Bakkerij", "Bjorn Bakkerij")).toBe(true);
  });

  it("reads letters before a name, or after it, as a person's initials rather than a legal form", () => {
    expect(companyNamesMatch("Jansen B.V.", "B.A. Jansen")).toBe(false);
    expect(companyNamesMatch("De Vries B.V.", "W.A. de Vries")).toBe(false);
    expect(companyNamesMatch("De Vries B.V.", "DE VRIES WA")).toBe(false);
    expect(companyNamesMatch("Jansen B.V.", "C.V. Jansen")).toBe(false);
  });

  it("drops a legal form for another one", () => {
    expect(companyNamesMatch("Jansen B.V.", "Jansen N.V.")).toBe(true);
  });

  it("does not let a bare legal form or an empty name match", () => {
    expect(companyNamesMatch("B.V.", "Acme B.V.")).toBe(false);
    expect(companyNamesMatch("Stichting", "Stichting")).toBe(false);
    expect(companyNamesMatch("", "")).toBe(false);
  });

  it("leaves namesMatch as it was for people's names", () => {
    expect(namesMatch("Jansen", "Bakkerij Jansen")).toBe(true);
  });
});
