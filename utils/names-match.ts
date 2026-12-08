/**
 * Letters that Unicode does not decompose into a base letter and an accent, as they
 * are commonly written on a keyboard without them: Bjørn as Bjorn or Bjoern, Æsa as
 * Aesa, Åse as Ase or Aase.
 */
const TRANSLITERATIONS: Record<string, string> = {
  ø: "o",
  æ: "ae",
  œ: "oe",
  ß: "ss",
  đ: "d",
  ð: "d",
  þ: "th",
  ł: "l",
};

/** Lower case, without accents, with ø, æ and the like as their transliterations. */
function plainLetters(name: string): string {
  return name
    .toLowerCase()
    .replace(/[øæœßđðþł]/g, (letter) => TRANSLITERATIONS[letter])
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

function nameParts(name: string): string[] {
  return plainLetters(name)
    // Å, Ø and Æ written with two letters: Aase, Bjoern.
    .replace(/aa/g, "a")
    .replace(/oe/g, "o")
    .replace(/[-']/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Whether two names are the same person's, ignoring case, accents, hyphens and
 * extra middle names: every word of the shorter name has to appear in the longer
 * one. Letters without an accent to strip, such as ø and æ, match their usual
 * transliterations.
 */
export function namesMatch(a: string, b: string): boolean {
  const partsA = nameParts(a);
  const partsB = nameParts(b);
  const [shorter, longer] = partsA.length <= partsB.length ? [partsA, partsB] : [partsB, partsA];
  return shorter.length > 0 && shorter.every((part) => longer.includes(part));
}

// Unlike in people's names, aa and oe are not read as å and ø: Baas is not Bas.
function companyNameWords(name: string): string[] {
  return plainLetters(name)
    .replace(/&/g, " en ")
    // B.V., N.V. and V.O.F. as BV, NV and VOF.
    .replace(/\./g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Legal forms that a company's name may or may not carry: the Dutch ones and the
 * Flemish ones a Belgian company holding a Dutch bank account may use. Longest first,
 * so "besloten vennootschap" goes before "vennootschap onder firma" is looked for.
 *
 * Written out, a legal form leads or ends the name: "Stichting De Koornbeurs".
 */
const WRITTEN_LEGAL_FORMS = [
  "besloten vennootschap met beperkte aansprakelijkheid",
  "besloten vennootschap",
  "naamloze vennootschap",
  "vennootschap onder firma",
  "commanditaire vennootschap",
  "cooperatieve vennootschap",
  "vereniging zonder winstoogmerk",
  "stichting",
  "vereniging",
  "cooperatie",
  "eenmanszaak",
  "maatschap",
].map(companyNameWords);

/**
 * Abbreviated, a legal form only ends the name: at the start, B.A., W.A. or C.V. are
 * a person's initials, as in "W.A. de Vries". The liability suffixes U.A., W.A. and
 * B.A. of a coöperatie are left in for the same reason ("DE VRIES WA").
 */
const ABBREVIATED_LEGAL_FORMS = ["comm v", "commv", "bvba", "bv", "nv", "vof", "cv", "vzw"].map(companyNameWords);

function startsWith(words: string[], form: string[]): boolean {
  return form.every((word, offset) => words[offset] === word);
}

function endsWith(words: string[], form: string[]): boolean {
  return form.length <= words.length && startsWith(words.slice(words.length - form.length), form);
}

function withoutLegalForms(words: string[]): string[] {
  let remaining = words;
  for (let trailing; (trailing = [...WRITTEN_LEGAL_FORMS, ...ABBREVIATED_LEGAL_FORMS].find((form) => endsWith(remaining, form))); ) {
    remaining = remaining.slice(0, remaining.length - trailing.length);
  }
  for (let leading; (leading = WRITTEN_LEGAL_FORMS.find((form) => startsWith(remaining, form))); ) {
    remaining = remaining.slice(leading.length);
  }
  return remaining;
}

/**
 * Whether two names are the same company's, ignoring case, accents, punctuation and
 * legal forms, with "&" read as "en": "Acme B.V." and "ACME BV", "Jansen & Zonen
 * V.O.F." and "Jansen en Zonen VOF". Unlike namesMatch, every word has to appear on
 * both sides: "Jansen B.V." is not "Bakkerij Jansen B.V.". A name that is nothing but
 * a legal form matches nothing.
 */
export function companyNamesMatch(a: string, b: string): boolean {
  const wordsA = withoutLegalForms(companyNameWords(a)).sort();
  const wordsB = withoutLegalForms(companyNameWords(b)).sort();
  return wordsA.length > 0 && wordsA.length === wordsB.length && wordsA.every((word, index) => word === wordsB[index]);
}
