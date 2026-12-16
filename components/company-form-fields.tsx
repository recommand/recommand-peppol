import { Input } from "@core/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/components/ui/select";
import { Combobox } from "@core/components/ui/combobox";
import { FormField, FormGrid } from "@core/components/form-section";
import { AlertTriangle } from "lucide-react";
import { StatusMessage } from "@recommand/components/status-feedback";
import { COUNTRIES } from "@peppol/utils/countries";
import { ISO_ICD_SCHEME_IDENTIFIERS } from "@peppol/utils/iso-icd-scheme-identifiers";
import type { CompanyFormData } from "@peppol/types/company";
import { zodValidCountryCodes } from "@peppol/db/schema";
import { z } from "zod";
import { useTranslation } from "@core/hooks/use-translation";
import { createRegionNames, regionDisplayName, sortByRegionDisplayName } from "@core/lib/regions";
import { schemeOptionLabel, useSchemeName } from "@peppol/components/companies/scheme-names";
import { validateCompanyNumbers } from "@peppol/utils/identifier-validation";
import { cleanEnterpriseNumber, cleanVatNumber } from "@peppol/utils/util";

type CountryCode = z.infer<typeof zodValidCountryCodes>;

export type CompanyIdentityFieldsValue = Pick<CompanyFormData, "country" | "vatNumber" | "enterpriseNumber" | "enterpriseNumberScheme">;
export type CompanyDetailsFieldsValue = Pick<CompanyFormData, "name" | "address" | "postalCode" | "city" | "email" | "phone">;
/** A message per identity field whose number does not pass its country's rules. */
export type CompanyIdentityErrors = Partial<Record<"vatNumber" | "enterpriseNumber", string>>;

type CompanyIdentityFieldsProps = {
    value: Partial<CompanyIdentityFieldsValue>;
    onChange: (updates: Partial<CompanyIdentityFieldsValue>) => void;
    showEnterpriseNumberForBelgianCompanies?: boolean;
    showDutchEnterpriseNumberSchemeAlert?: boolean;
    errors?: CompanyIdentityErrors;
    /** Called when the VAT or enterprise number field loses focus, to check what was typed. */
    onFieldBlur?: (field: keyof CompanyIdentityErrors) => void;
};

type CompanyDetailsFieldsProps = {
    value: Partial<CompanyDetailsFieldsValue>;
    onChange: (updates: Partial<CompanyDetailsFieldsValue>) => void;
};

export function getCompanyCountryDefaults(country: CountryCode): CompanyIdentityFieldsValue {
    const countryInfo = COUNTRIES.find((entry) => entry.code === country);
    const hasDefaultScheme = countryInfo?.defaultEnterpriseNumberScheme
        ? ISO_ICD_SCHEME_IDENTIFIERS.some((scheme) => scheme.key === countryInfo.defaultEnterpriseNumberScheme)
        : false;

    return {
        country,
        vatNumber: null,
        enterpriseNumber: null,
        enterpriseNumberScheme: hasDefaultScheme ? countryInfo?.defaultEnterpriseNumberScheme ?? null : null,
    };
}

export function hasRequiredCompanyDetails(value: Partial<CompanyDetailsFieldsValue>) {
    return Boolean(value.name?.trim() && value.address?.trim() && String(value.postalCode ?? "").trim() && String(value.city ?? "").trim());
}

/**
 * Checks the VAT and enterprise number against the country with the same rules the
 * server applies when the company is saved, so a number in the wrong format is caught
 * at the field instead of after submitting. Empty numbers pass: both are optional.
 */
export function validateCompanyIdentity(value: Partial<CompanyIdentityFieldsValue>): CompanyIdentityErrors {
    const errors: CompanyIdentityErrors = {};
    const country = value.country ?? null;
    const vatNumber = cleanVatNumber(value.vatNumber?.trim() || null);
    const enterpriseNumber = cleanEnterpriseNumber(value.enterpriseNumber?.trim() || null);
    try {
        validateCompanyNumbers({ country, vatNumber });
    } catch (error) {
        errors.vatNumber = error instanceof Error ? error.message : String(error);
    }
    try {
        validateCompanyNumbers({ country, enterpriseNumber, enterpriseNumberScheme: value.enterpriseNumberScheme });
    } catch (error) {
        errors.enterpriseNumber = error instanceof Error ? error.message : String(error);
    }
    return errors;
}

function describedBy(id: string, help: unknown, error?: unknown) {
    return [help ? `${id}-help` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
}

export function CompanyIdentityFields({
    value,
    onChange,
    showEnterpriseNumberForBelgianCompanies = false,
    showDutchEnterpriseNumberSchemeAlert = false,
    errors,
    onFieldBlur,
}: CompanyIdentityFieldsProps) {
    const { t, language } = useTranslation();
    const schemeName = useSchemeName();
    const regionNames = createRegionNames(language);
    const country = value.country ?? "";
    const vatNumber = value.vatNumber ?? "";
    const enterpriseNumber = value.enterpriseNumber ?? "";
    const enterpriseNumberScheme = value.enterpriseNumberScheme ?? "";
    const countryInfo = COUNTRIES.find((entry) => entry.code === country);
    const countryName = countryInfo ? regionDisplayName(regionNames, countryInfo.code, countryInfo.name) : "";
    const countryOptions = sortByRegionDisplayName(
        COUNTRIES.filter((entry) => entry.supportLevel !== "unsupported" || entry.code === country),
        regionNames,
    );
    const schemeOptions = ISO_ICD_SCHEME_IDENTIFIERS.map((scheme) => ({
        value: scheme.key,
        label: schemeOptionLabel(scheme.key, schemeName(scheme.key)),
    }));

    const vatHelp =
        country === "BE"
            ? t`For Belgian businesses, the VAT number will be used to infer the enterprise number.`
            : country === "NL"
              ? t`For Dutch businesses, the VAT number format is NL + 9 digits + B + 2 digits (e.g. NL123456789B01).`
              : country === "DE"
                ? t`For German businesses, the VAT number (USt-IdNr., e.g. DE123456788) becomes your Peppol ID under scheme 9930 and, as GEBA, under scheme 0246. Without a VAT number, add your GLN (scheme 0088) or IBAN (scheme 9918) as a Peppol ID after creating the company.`
                : undefined;
    const enterpriseNumberHelp =
        country === "FR"
            ? t`For French businesses, select scheme 0002 and enter the 9 digit SIREN. The establishment SIRET is requested during verification.`
            : country === "AD"
              ? t`For Andorran businesses, enter the NRT (e.g. L712345A). It becomes your Peppol ID under scheme 9922, with the AD prefix. Leave the VAT number empty if your invoices are not subject to VAT.`
              : country === "LU"
                ? t`For Luxembourg businesses, enter the 11 digit matricule rather than the RCS number. The matricule becomes your Peppol ID under scheme 0240.`
                : country === "BE"
                  ? t`Belgian businesses without a VAT number enter their 10 digit enterprise number here. With a VAT number it is taken from that.`
                  : undefined;

    return (
        <FormGrid>
            <FormField label={t`Country`} htmlFor="company-country" className="sm:col-span-2">
                <Select
                    value={country}
                    onValueChange={(nextCountry) => onChange(getCompanyCountryDefaults(nextCountry as CountryCode))}
                >
                    <SelectTrigger id="company-country" className="w-full" aria-required>
                        <SelectValue placeholder={t`Select a country`} />
                    </SelectTrigger>
                    <SelectContent>
                        {countryOptions.map((countryOption) => (
                            <SelectItem key={countryOption.code} value={countryOption.code}>
                                {countryOption.flag} {regionDisplayName(regionNames, countryOption.code, countryOption.name)}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                {countryInfo?.supportLevel === "partial" && (
                    <StatusMessage
                        tone="warning"
                        icon={AlertTriangle}
                        title={t`${countryName} is partially supported`}
                        description={t`Companies in ${countryName} are functional, but some country-specific features or requirements may not be covered yet.`}
                    />
                )}
                {countryInfo?.supportLevel === "unsupported" && (
                    <StatusMessage
                        tone="warning"
                        icon={AlertTriangle}
                        title={t`${countryName} is currently not supported`}
                        description={t`New companies cannot be created in ${countryName}, and existing companies cannot switch to it. We are working on supporting more countries in the future. Would you like to see support for ${countryName}? Let us know via support@recommand.eu.`}
                    />
                )}
            </FormField>
            <FormField label={t`VAT number`} htmlFor="company-vat-number" optional help={vatHelp} error={errors?.vatNumber} className="sm:col-span-2">
                <Input
                    id="company-vat-number"
                    value={vatNumber}
                    onChange={(event) => onChange({ vatNumber: event.target.value || null })}
                    onBlur={() => onFieldBlur?.("vatNumber")}
                    aria-describedby={describedBy("company-vat-number", vatHelp, errors?.vatNumber)}
                    aria-invalid={errors?.vatNumber ? true : undefined}
                    autoComplete="off"
                />
            </FormField>
            {(country !== "BE" || showEnterpriseNumberForBelgianCompanies) && (
                <>
                    <FormField label={t`Enterprise number scheme`} htmlFor="company-enterprise-number-scheme" optional className="sm:col-span-2">
                        <Combobox
                            id="company-enterprise-number-scheme"
                            value={enterpriseNumberScheme}
                            onValueChange={(nextScheme) => onChange({ enterpriseNumberScheme: nextScheme || null })}
                            options={schemeOptions}
                            placeholder={t`Select a scheme`}
                            searchPlaceholder={t`Search by code or name`}
                            emptyText={t`No scheme found.`}
                            className="w-full"
                        />
                    </FormField>
                    <FormField
                        label={t`Enterprise number`}
                        htmlFor="company-enterprise-number"
                        optional
                        help={enterpriseNumberHelp}
                        error={errors?.enterpriseNumber}
                        className="sm:col-span-2"
                    >
                        <Input
                            id="company-enterprise-number"
                            value={enterpriseNumber}
                            onChange={(event) => onChange({ enterpriseNumber: event.target.value || null })}
                            onBlur={() => onFieldBlur?.("enterpriseNumber")}
                            aria-describedby={describedBy("company-enterprise-number", enterpriseNumberHelp, errors?.enterpriseNumber)}
                            aria-invalid={errors?.enterpriseNumber ? true : undefined}
                            autoComplete="off"
                        />
                        {showDutchEnterpriseNumberSchemeAlert && country === "NL" && enterpriseNumberScheme !== "0106" && enterpriseNumberScheme !== "0190" && enterpriseNumber.trim() && (
                            <StatusMessage
                                tone="warning"
                                icon={AlertTriangle}
                                title={t`Enterprise number scheme 0106 or 0190 required`}
                                description={t`For Dutch sellers, the scheme identifier is required to be able to send invoices and credit notes.`}
                            />
                        )}
                    </FormField>
                </>
            )}
        </FormGrid>
    );
}

export function CompanyDetailsFields({ value, onChange }: CompanyDetailsFieldsProps) {
    const { t } = useTranslation();
    return (
        <FormGrid>
            <FormField label={t`Company name`} htmlFor="company-name" className="sm:col-span-2">
                <Input
                    id="company-name"
                    value={value.name ?? ""}
                    onChange={(event) => onChange({ name: event.target.value })}
                    autoComplete="organization"
                    required
                />
            </FormField>
            <FormField label={t`Street address`} htmlFor="company-address" className="sm:col-span-2">
                <Input
                    id="company-address"
                    value={value.address ?? ""}
                    onChange={(event) => onChange({ address: event.target.value })}
                    autoComplete="street-address"
                    required
                />
            </FormField>
            <FormField label={t`Postal code`} htmlFor="company-postal-code">
                <Input
                    id="company-postal-code"
                    value={value.postalCode ?? ""}
                    onChange={(event) => onChange({ postalCode: event.target.value })}
                    autoComplete="postal-code"
                    required
                />
            </FormField>
            <FormField label={t`City`} htmlFor="company-city">
                <Input
                    id="company-city"
                    value={value.city ?? ""}
                    onChange={(event) => onChange({ city: event.target.value })}
                    autoComplete="address-level2"
                    required
                />
            </FormField>
            <FormField label={t`Email`} htmlFor="company-email" optional>
                <Input
                    id="company-email"
                    type="email"
                    value={value.email ?? ""}
                    onChange={(event) => onChange({ email: event.target.value || null })}
                    autoComplete="email"
                />
            </FormField>
            <FormField label={t`Phone`} htmlFor="company-phone" optional>
                <Input
                    id="company-phone"
                    type="tel"
                    value={value.phone ?? ""}
                    onChange={(event) => onChange({ phone: event.target.value || null })}
                    autoComplete="tel"
                />
            </FormField>
        </FormGrid>
    );
}
