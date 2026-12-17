import { otherAddresses, type SchemeSuggestion } from "@peppol/utils/identifiers/scheme-suggestions";
import type { AddressStatus } from "./check-recipient";

/**
 * A known case a lookup result matches, so the page can say what is going on and what
 * to do, as support would:
 * - `responses-only`: registered, but only for response documents such as the Invoice
 *   Response, so it cannot receive invoices.
 * - `not-registered-here`: an address that is not on Peppol, while the same number has
 *   `otherAddresses` the company could be registered under instead, such as a Belgian
 *   company's VAT number (9925) for its enterprise number (0208). `enterpriseNumber`
 *   says it was a Belgian enterprise number, as large companies often receive on a GLN.
 * - `vat-without-prefix`: a 9925 address whose VAT number has no country prefix.
 *   `corrected` is the address with the Belgian prefix when the number is Belgian.
 */
export type OutcomeHint =
  | { kind: "responses-only" }
  | { kind: "not-registered-here"; otherAddresses: SchemeSuggestion[]; enterpriseNumber: boolean }
  | { kind: "vat-without-prefix"; corrected: string | null };

const RESPONSE_DOCUMENT = "ApplicationResponse-2::ApplicationResponse";

/** The known cases an address's result matches, from the address and the result alone. */
export function outcomeHints(address: string, status: AddressStatus, documentTypeIds: string[]): OutcomeHint[] {
  const [scheme, ...rest] = address.split(":");
  const identifier = rest.join(":");
  const hints: OutcomeHint[] = [];

  if (scheme === "9925" && /^\d/.test(identifier)) {
    const digits = identifier.replace(/\D/g, "");
    hints.push({ kind: "vat-without-prefix", corrected: /^[01]\d{9}$/.test(digits) ? `9925:BE${digits}` : null });
  }

  // A VAT number missing its prefix has its own hint, with the address it should have been.
  if (status === "not-registered" && hints.length === 0) {
    const others = otherAddresses(address);
    if (others.length > 0 || scheme === "0208") {
      hints.push({ kind: "not-registered-here", otherAddresses: others, enterpriseNumber: scheme === "0208" });
    }
  }

  const registered = status === "receives" || status === "not-for-type";
  if (registered && documentTypeIds.length > 0 && documentTypeIds.every((id) => id.includes(RESPONSE_DOCUMENT))) {
    hints.push({ kind: "responses-only" });
  }

  return hints;
}
