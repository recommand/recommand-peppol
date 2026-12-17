import { suggestSchemes, suggestVatAddresses, type SchemeSuggestion } from "@peppol/utils/identifiers/scheme-suggestions";

export type { SchemeSuggestion };

/**
 * What the recipient field holds, and so what Verify recipient checks:
 *
 * - `address`: one Peppol address to check: a Peppol ID as typed, or a VAT number that
 *   can be registered under one address only.
 * - `choose`: a VAT number that can be registered under more than one address (see
 *   suggestVatAddresses), or a number without a scheme or prefix, whose country cannot
 *   be known (see suggestSchemes). Nothing is checked until one of `suggestions` is
 *   picked, so only the address meant is looked up. `suggestions` is empty for a number
 *   that matches no country's rules.
 * - `invalid`: anything else.
 */
export type RecipientInput =
  | { kind: "empty" }
  | { kind: "address"; address: string; from: "peppol-id" | "vat-number" }
  | { kind: "choose"; number: string; from: "vat-number" | "bare-number"; suggestions: SchemeSuggestion[] }
  | { kind: "invalid" };

const PARTICIPANT_PREFIX = /^iso6523-actorid-upis::/i;
const PEPPOL_ID = /^(\d{4}):(\S+)$/;
const VAT_NUMBER = /^[A-Z]{2}(?=(?:[A-Z]*\d){2})[A-Z0-9]+$/;
const BARE_NUMBER = /^[0-9][0-9 .-]*$/;
const VAT_SEPARATORS = /^[A-Za-z]{2}[0-9A-Za-z .-]+$/;

export function parseRecipientInput(
  value: string,
  { preferredCountries = [] }: { preferredCountries?: string[] } = {},
): RecipientInput {
  const trimmed = value.trim().replace(PARTICIPANT_PREFIX, "");
  if (!trimmed) return { kind: "empty" };

  const peppolId = trimmed.match(PEPPOL_ID);
  if (peppolId) return { kind: "address", address: `${peppolId[1]}:${peppolId[2]}`, from: "peppol-id" };

  if (BARE_NUMBER.test(trimmed)) {
    const number = trimmed.replace(/[^0-9]/g, "");
    return { kind: "choose", number, from: "bare-number", suggestions: suggestSchemes(number, { preferredCountries }) };
  }

  const compact = trimmed.replace(/[ .-]/g, "").toUpperCase();
  if (VAT_SEPARATORS.test(trimmed) && VAT_NUMBER.test(compact)) {
    const suggestions = suggestVatAddresses(compact);
    if (suggestions.length === 0) return { kind: "invalid" };
    if (suggestions.length === 1) return { kind: "address", address: suggestions[0].address, from: "vat-number" };
    return { kind: "choose", number: compact, from: "vat-number", suggestions };
  }

  return { kind: "invalid" };
}
