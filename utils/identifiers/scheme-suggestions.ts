import { COUNTRIES } from "@peppol/utils/countries";
import { countryIdentifierRules, getCountryIdentifierRules } from "./countries";
import { validateGln } from "./international";
import type { IdentifierValidator } from "./validators";
import { PEPPOL_VAT_SCHEMES } from "./peppol-schemes";
import { countryOfVatPrefix, vatNumberIdentifier } from "./vat-number";

/**
 * A Peppol address a number typed without a scheme could be.
 *
 * - `kind`: what the number would be: a company's enterprise (business register) number,
 *   its VAT number with the country's prefix added, a GS1 GLN, or an identifier the
 *   country's rules build from the VAT number (`derived`), such as a Finnish OVT code.
 * - `country`: the ISO 3166-1 code of the country it would belong to, null for a GLN.
 * - `checkDigits`: whether the number's check digits fit the country's rules: `fit`;
 *   `none` when the country's number has no check digit, so only its length and form
 *   match; `wrong` when they do not fit, as for a mistyped number.
 */
export type SchemeSuggestion = {
  address: string;
  scheme: string;
  kind: "enterprise-number" | "vat-number" | "gln" | "derived";
  country: string | null;
  checkDigits: "fit" | "none" | "wrong";
};

function passes(validate: IdentifierValidator, value: string): boolean {
  try {
    validate(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * How a number's check digits fare under a validator. A check digit shows as a position
 * where every other digit makes the number fail, as a check over the number does; a
 * validator that only looks at length and form accepts some of them. The last few digits
 * are tried, as a check digit is near the end, but can be followed by a suffix such as
 * the Dutch B01.
 */
function checkDigitsOf(validate: (value: string) => boolean, value: string): SchemeSuggestion["checkDigits"] {
  if (!validate(value)) return "wrong";
  const positions = [...value].flatMap((char, index) => (/\d/.test(char) ? [index] : [])).slice(-4);
  const checked = positions.some((index) =>
    Array.from({ length: 9 }, (_, step) => (Number(value[index]) + step + 1) % 10).every(
      (digit) => !validate(`${value.slice(0, index)}${digit}${value.slice(index + 1)}`),
    ),
  );
  return checked ? "fit" : "none";
}

/**
 * The Peppol addresses a number typed without a scheme or country prefix could be, from
 * each country's identifier rules: as its enterprise number under the country's default
 * enterprise scheme, as its VAT number under the country's VAT scheme, and as a GLN.
 *
 * Numbers whose check digits fit come first, then those that only match in length and
 * form. Within each, the countries in `preferredCountries` come first, in that order,
 * then the others by name, keeping a country's suggestions together.
 */
export function suggestSchemes(number: string, { preferredCountries = [] }: { preferredCountries?: string[] } = {}): SchemeSuggestion[] {
  const digits = number.replace(/[\s.-]/g, "");
  if (!/^\d+$/.test(digits)) return [];

  const suggestions: SchemeSuggestion[] = [];
  const seen = new Set<string>();
  const add = (suggestion: SchemeSuggestion) => {
    if (seen.has(suggestion.address)) return;
    seen.add(suggestion.address);
    suggestions.push(suggestion);
  };

  for (const rules of countryIdentifierRules) {
    const country = COUNTRIES.find((info) => info.code === rules.country);
    if (!country) continue;

    const enterpriseNumber = rules.enterpriseNumber;
    const enterpriseScheme = country.defaultEnterpriseNumberScheme;
    if (enterpriseNumber && enterpriseScheme && passes(enterpriseNumber, digits)) {
      add({
        address: `${enterpriseScheme}:${digits}`,
        scheme: enterpriseScheme,
        kind: "enterprise-number",
        country: country.code,
        checkDigits: checkDigitsOf((value) => passes(enterpriseNumber, value), digits),
      });
    }

    const vatNumber = rules.vatNumber;
    const prefix = rules.vatPrefixes?.[0] ?? country.code;
    if (vatNumber && passes(vatNumber, `${prefix}${digits}`)) {
      const identifier = vatNumberIdentifier(country.code, `${prefix}${digits}`, { schemes: "codeList" });
      if (identifier) {
        // A prefix the scheme's guidance leaves out, such as Greece's EL under 9933, is left out here too.
        const published = identifier.identifier.replace(rules.optionalPrefixes?.[identifier.scheme] ?? /^$/, "");
        add({
          address: `${identifier.scheme}:${published}`,
          scheme: identifier.scheme,
          kind: "vat-number",
          country: country.code,
          checkDigits: checkDigitsOf((value) => passes(vatNumber, `${prefix}${value}`), digits),
        });
      }
    }
  }

  if (passes(validateGln, digits)) {
    add({ address: `0088:${digits}`, scheme: "0088", kind: "gln", country: null, checkDigits: "fit" });
  }

  const countryName = (code: string | null) => (code ? (COUNTRIES.find((info) => info.code === code)?.name ?? code) : "");
  const preferredRank = (code: string | null) => {
    const index = code ? preferredCountries.indexOf(code) : -1;
    return index === -1 ? preferredCountries.length : index;
  };
  // A country is confirmed when any of its suggestions is, so its suggestions stay together.
  const confirmedCountries = new Set(suggestions.filter((s) => s.checkDigits === "fit").map((s) => s.country));

  return suggestions
    .map((suggestion, order) => ({ suggestion, order }))
    .sort((a, b) => {
      const confirmed = Number(!confirmedCountries.has(a.suggestion.country)) - Number(!confirmedCountries.has(b.suggestion.country));
      if (confirmed !== 0) return confirmed;
      const preferred = preferredRank(a.suggestion.country) - preferredRank(b.suggestion.country);
      if (preferred !== 0) return preferred;
      const name = countryName(a.suggestion.country).localeCompare(countryName(b.suggestion.country));
      return name !== 0 ? name : a.order - b.order;
    })
    .map(({ suggestion }) => suggestion);
}

/**
 * The Peppol addresses a VAT number typed with its country prefix could be registered
 * under: its VAT number on the country's VAT scheme, which comes first; its enterprise
 * number, when the digits after the prefix are one, as for Belgium; and the identifiers
 * the country's rules build from a VAT number, such as a Finnish OVT code.
 *
 * Returns nothing when the prefix belongs to no country, or the country has none of these.
 */
export function suggestVatAddresses(vatNumber: string): SchemeSuggestion[] {
  const compact = vatNumber.replace(/[\s.-]/g, "").toUpperCase();
  const country = /^[A-Z]{2}/.test(compact) ? countryOfVatPrefix(compact.slice(0, 2)) : null;
  if (!country) return [];

  const rules = getCountryIdentifierRules(country);
  const vatCheck = rules?.vatNumber
    ? checkDigitsOf((value) => passes(rules.vatNumber as IdentifierValidator, value), compact)
    : "none";
  const suggestions: SchemeSuggestion[] = [];
  const seen = new Set<string>();
  const add = (suggestion: SchemeSuggestion) => {
    if (seen.has(suggestion.address)) return;
    seen.add(suggestion.address);
    suggestions.push(suggestion);
  };

  const vat = vatNumberIdentifier(null, compact, { schemes: "codeList" });
  if (vat) {
    add({ address: `${vat.scheme}:${vat.identifier}`, scheme: vat.scheme, kind: "vat-number", country, checkDigits: vatCheck });
  }

  const rest = compact.slice(2);
  const enterpriseNumber = rules?.enterpriseNumber;
  const enterpriseScheme = COUNTRIES.find((info) => info.code === country)?.defaultEnterpriseNumberScheme;
  const isEnterpriseNumber = !!enterpriseNumber && passes(enterpriseNumber, rest);
  if (enterpriseNumber && enterpriseScheme && isEnterpriseNumber) {
    add({
      address: `${enterpriseScheme}:${rest}`,
      scheme: enterpriseScheme,
      kind: "enterprise-number",
      country,
      checkDigits: checkDigitsOf((value) => passes(enterpriseNumber, value), rest),
    });
  }

  // Built only from a VAT number that holds up, as the rules expect a company's own.
  if (vatCheck !== "wrong") {
    const derived = rules?.derivedIdentifiers?.({ enterpriseNumber: isEnterpriseNumber ? rest : null, vatNumber: compact }) ?? [];
    for (const identifier of derived) {
      add({
        address: `${identifier.scheme}:${identifier.identifier}`,
        scheme: identifier.scheme,
        kind: "derived",
        country,
        checkDigits: vatCheck,
      });
    }
  }

  return suggestions;
}

/** The country whose enterprise or VAT numbers a scheme carries, when it is one country's. */
function countryOfScheme(scheme: string): string | null {
  const country = COUNTRIES.find(
    (info) => info.defaultEnterpriseNumberScheme === scheme || info.defaultVatScheme === scheme,
  );
  return country?.code ?? PEPPOL_VAT_SCHEMES[scheme] ?? null;
}

/**
 * The other addresses the number in a Peppol address could be registered under, in the
 * same country: for a Belgian enterprise number on 0208, its VAT number on 9925, and the
 * other way round. A company is often registered under one of its numbers only, so these
 * are where to look when the address is not on Peppol.
 */
export function otherAddresses(address: string): SchemeSuggestion[] {
  const [scheme, ...rest] = address.split(":");
  const identifier = rest.join(":").toUpperCase();
  if (!scheme || !identifier) return [];

  const candidates = /^[A-Z]{2}/.test(identifier)
    ? suggestVatAddresses(identifier)
    : (() => {
        const country = countryOfScheme(scheme);
        return country ? suggestSchemes(identifier).filter((suggestion) => suggestion.country === country) : [];
      })();
  return candidates.filter(
    (suggestion) => suggestion.address.toUpperCase() !== address.toUpperCase() && suggestion.checkDigits !== "wrong",
  );
}
