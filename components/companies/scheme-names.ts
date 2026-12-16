import { useTranslation } from '@core/hooks/use-translation';
import { ISO_ICD_SCHEME_IDENTIFIERS } from '@peppol/utils/iso-icd-scheme-identifiers';

/**
 * The name of an identifier scheme in the user's language. The schemes a
 * company is most likely to use have a short name of their own; the others
 * keep the name from the ISO 6523 register, which is in the language of the
 * organisation that registered it.
 */
export function useSchemeName() {
  const { t } = useTranslation();
  const names: Record<string, string> = {
    '0002': t`French SIREN number`,
    '0007': t`Swedish organisation number`,
    '0009': t`French SIRET number`,
    '0060': t`DUNS number`,
    '0088': t`Global Location Number (GLN)`,
    '0106': t`Dutch Chamber of Commerce number (KvK)`,
    '0151': t`Australian Business Number (ABN)`,
    '0184': t`Danish CVR number`,
    '0190': t`Dutch government organisation number (OIN)`,
    '0191': t`Estonian company code`,
    '0192': t`Norwegian organisation number`,
    '0196': t`Icelandic kennitala`,
    '0200': t`Lithuanian legal entity code`,
    '0204': t`German Leitweg-ID`,
    '0208': t`Belgian enterprise number`,
    '0210': t`Italian tax code (codice fiscale)`,
    '0211': t`Italian VAT number (partita IVA)`,
    '0216': t`Finnish OVT code`,
    '0218': t`Latvian registration number`,
    '0225': t`French electronic address (SIREN)`,
    '0240': t`Luxembourg matricule`,
    '0246': t`German GEBA`,
    '9918': t`IBAN`,
    '9925': t`Belgian VAT number`,
    '9930': t`German VAT number`,
  };
  return (scheme: string): string | undefined =>
    names[scheme] ?? ISO_ICD_SCHEME_IDENTIFIERS.find((entry) => entry.key === scheme)?.name;
}

/** A scheme as it is shown in a list to choose from: its code, then its name. */
export function schemeOptionLabel(scheme: string, name: string | undefined) {
  return name ? `${scheme} · ${name}` : scheme;
}
