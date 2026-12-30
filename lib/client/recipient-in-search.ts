import { countryIdentifierRules } from "@peppol/utils/identifiers/countries";
import { validateGln } from "@peppol/utils/identifiers/international";
import type { IdentifierValidator } from "@peppol/utils/identifiers/validators";

const PEPPOL_ID = /^\d{4}:\S{4,}$/;
const BARE_NUMBER = /^\d[\d .-]*$/;
const VAT_NUMBER = /^[A-Za-z]{2}[\dA-Za-z .-]+$/;

function passes(validate: IdentifierValidator | undefined, value: string): boolean {
  if (!validate) return false;
  try {
    validate(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * The recipient a search names, as typed, or null when it names none: a Peppol
 * ID, a VAT number with its country prefix, or a number without either that is
 * an enterprise number, VAT number or GLN by some country's rules. Those rules
 * keep most other numbers, such as an invoice number, from counting as one.
 */
export function recipientInSearch(query: string): string | null {
  const typed = query.trim();
  if (PEPPOL_ID.test(typed)) return typed;

  if (BARE_NUMBER.test(typed)) {
    const digits = typed.replace(/\D/g, "");
    const isKnown =
      passes(validateGln, digits) ||
      countryIdentifierRules.some(
        (rules) =>
          passes(rules.enterpriseNumber, digits) ||
          passes(rules.vatNumber, `${rules.vatPrefixes?.[0] ?? rules.country}${digits}`)
      );
    return isKnown ? typed : null;
  }

  if (VAT_NUMBER.test(typed)) {
    const compact = typed.replace(/[ .-]/g, "").toUpperCase();
    const rules = countryIdentifierRules.find((country) =>
      (country.vatPrefixes ?? [country.country]).includes(compact.slice(0, 2))
    );
    return passes(rules?.vatNumber, compact) ? typed : null;
  }

  return null;
}
