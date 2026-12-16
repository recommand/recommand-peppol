import { FormField, FormGrid } from "@core/components/form-section";
import { Input } from "@core/components/ui/input";
import { Combobox } from "@core/components/ui/combobox";
import type { Party } from "@peppol/utils/parsing/invoice/schemas";
import { COUNTRIES } from "@peppol/utils/countries";
import { useTranslation } from "@core/hooks/use-translation";
import { createRegionNames, regionDisplayName, sortByRegionDisplayName } from "@core/lib/regions";
import { useFieldErrors, useOnlyMissing } from "./send-errors";

interface PartyFormProps {
  party: Partial<Party>;
  onChange: (party: Partial<Party>) => void;
  required?: boolean;
  disabled?: boolean;
  /** The party's path in the request, such as "document.buyer", for its field errors. */
  path: string;
}

type Field = "name" | "vatNumber" | "street" | "street2" | "postalZone" | "city" | "country";

/** Fields the request takes as null when they are left empty. */
const OPTIONAL_FIELDS: Field[] = ["vatNumber", "street2"];

export function PartyForm({ party, onChange, required = false, disabled = false, path }: PartyFormProps) {
  const { t, language } = useTranslation();
  const regionNames = createRegionNames(language);
  const countryOptions = sortByRegionDisplayName(COUNTRIES, regionNames).map((country) => ({
    value: country.code,
    label: `${country.flag} ${regionDisplayName(regionNames, country.code, country.name)}`,
  }));
  const fieldError = useFieldErrors();
  const onlyMissing = useOnlyMissing();

  const handleChange = (field: Field, value: string) => {
    onChange({ ...party, [field]: OPTIONAL_FIELDS.includes(field) && value === "" ? null : value });
  };

  // An empty required field is marked by its border alone: a "Required" line
  // under it would move the fields below up as soon as it is filled in. The
  // section's heading and the summary by the send button say what is missing.
  const field = (id: Field) => {
    const fieldPath = `${path}.${id}`;
    const error = fieldError(fieldPath);
    const shown = error && !onlyMissing(fieldPath) ? error : undefined;
    return {
      error: shown,
      inputProps: {
        id: `party-${id}`,
        disabled,
        "aria-invalid": !!error || undefined,
        "aria-describedby": shown ? `party-${id}-error` : undefined,
      },
    };
  };
  const name = field("name");
  const vatNumber = field("vatNumber");
  const street = field("street");
  const street2 = field("street2");
  const postalZone = field("postalZone");
  const city = field("city");
  const country = field("country");

  return (
    <FormGrid>
      <FormField label={t`Company name`} htmlFor="party-name" error={name.error}>
        <Input
          {...name.inputProps}
          value={party.name || ""}
          onChange={(e) => handleChange("name", e.target.value)}
          required={required}
        />
      </FormField>
      {/* Optional even when the party is required: an organisation without a
          VAT number, such as a school or a non-profit, is invoiced with only its
          name, address and Peppol ID. */}
      <FormField label={t`VAT number`} htmlFor="party-vatNumber" optional error={vatNumber.error}>
        <Input
          {...vatNumber.inputProps}
          value={party.vatNumber || ""}
          onChange={(e) => handleChange("vatNumber", e.target.value)}
        />
      </FormField>
      <FormField label={t`Street address`} htmlFor="party-street" optional={!required} error={street.error}>
        <Input
          {...street.inputProps}
          value={party.street || ""}
          onChange={(e) => handleChange("street", e.target.value)}
          required={required}
        />
      </FormField>
      <FormField label={t`Address line 2`} htmlFor="party-street2" optional error={street2.error}>
        <Input
          {...street2.inputProps}
          value={party.street2 || ""}
          onChange={(e) => handleChange("street2", e.target.value)}
        />
      </FormField>
      <FormField label={t`Postal code`} htmlFor="party-postalZone" optional={!required} error={postalZone.error}>
        <Input
          {...postalZone.inputProps}
          value={party.postalZone || ""}
          onChange={(e) => handleChange("postalZone", e.target.value)}
          required={required}
        />
      </FormField>
      <FormField label={t`City`} htmlFor="party-city" optional={!required} error={city.error}>
        <Input
          {...city.inputProps}
          value={party.city || ""}
          onChange={(e) => handleChange("city", e.target.value)}
          required={required}
        />
      </FormField>
      <FormField label={t`Country`} htmlFor="party-country" optional={!required} error={country.error}>
        <Combobox
          {...country.inputProps}
          value={party.country || ""}
          // Choosing the chosen country again clears it; a required one stays.
          onValueChange={(value) => {
            if (value || !required) handleChange("country", value);
          }}
          options={countryOptions}
          placeholder={t`Select country`}
          searchPlaceholder={t`Search countries...`}
          emptyText={t`No country found.`}
          aria-required={required || undefined}
        />
      </FormField>
    </FormGrid>
  );
}
