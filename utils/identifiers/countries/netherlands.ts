import { UserFacingError } from "@peppol/utils/util";
import type { CountryIdentifierRules } from "../validators";

export function validateDutchEnterpriseNumber(identifier: string): void {
  const digits = identifier.replace(/[\.\-\s]/g, "");

  if (!/^\d{8}$/.test(digits)) {
    throw new UserFacingError(
      "Dutch enterprise number (KVK) must be exactly 8 digits (got " +
        digits.length +
        ")"
    );
  }
}

/**
 * The establishment number (vestigingsnummer) the Dutch business register gives each
 * location of a company: 12 digits. It is not the KVK number of 8 digits, which names
 * the company itself and belongs under scheme 0106.
 */
export function validateDutchEstablishmentNumber(identifier: string): void {
  const digits = identifier.replace(/[\.\-\s]/g, "");

  if (/^\d{8}$/.test(digits)) {
    throw new UserFacingError(
      "Scheme 0217 takes a Dutch establishment number (vestigingsnummer) of 12 digits. A KVK number of 8 digits belongs under scheme 0106."
    );
  }
  if (!/^\d{12}$/.test(digits)) {
    throw new UserFacingError(
      "Dutch establishment number (vestigingsnummer) must be exactly 12 digits (got " +
        digits.length +
        ")"
    );
  }
}

export function validateDutchVatNumber(identifier: string): void {
  const cleaned = identifier.replace(/[\.\-\s]/g, "").toUpperCase();

  if (!cleaned.startsWith("NL")) {
    throw new UserFacingError("Dutch VAT number must start with 'NL'");
  }

  const afterPrefix = cleaned.substring(2);

  if (!/^\d{9}B\d{2}$/.test(afterPrefix)) {
    throw new UserFacingError(
      "Dutch VAT number must have the format NL + 9 digits + B + 2 digits (e.g. NL123456789B01)"
    );
  }
}

export const netherlands: CountryIdentifierRules = {
  country: "NL",
  vatNumber: validateDutchVatNumber,
  enterpriseNumber: validateDutchEnterpriseNumber,
};
