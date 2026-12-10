import { FormField, FormGrid } from "@core/components/form-section";
import { Input } from "@core/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/components/ui/select";
import type { Party } from "@peppol/utils/parsing/invoice/schemas";
import { COUNTRIES } from "@peppol/utils/countries";
import { useTranslation } from "@core/hooks/use-translation";
import { createRegionNames, regionDisplayName, sortByRegionDisplayName } from "@core/lib/regions";
import { useFieldError } from "./send-errors";

interface PartyFormProps {
  party: Partial<Party>;
  onChange: (party: Partial<Party>) => void;
  required?: boolean;
  disabled?: boolean;
  /** The party's path in the request, such as "document.buyer", for its field errors. */
  path: string;
}

export function PartyForm({ party, onChange, required = false, disabled = false, path }: PartyFormProps) {
  const { t, language } = useTranslation();
  const regionNames = createRegionNames(language);
  const countryOptions = sortByRegionDisplayName(COUNTRIES, regionNames);
  const handleChange = (field: keyof Party, value: string) => {
    onChange({ ...party, [field]: value });
  };

  const errors = {
    name: useFieldError(`${path}.name`),
    vatNumber: useFieldError(`${path}.vatNumber`),
    street: useFieldError(`${path}.street`),
    street2: useFieldError(`${path}.street2`),
    city: useFieldError(`${path}.city`),
    postalZone: useFieldError(`${path}.postalZone`),
    country: useFieldError(`${path}.country`),
  };
  const describedBy = (id: keyof typeof errors) => (errors[id] ? `party-${id}-error` : undefined);

  return (
    <FormGrid>
      <FormField label={t`Company name`} htmlFor="party-name" error={errors.name}>
        <Input
          id="party-name"
          value={party.name || ""}
          onChange={(e) => handleChange("name", e.target.value)}
          required={required}
          disabled={disabled}
          aria-invalid={!!errors.name || undefined}
          aria-describedby={describedBy("name")}
        />
      </FormField>
      {/* Optional even when the party is required: an organisation without a
          VAT number, such as a school or a non-profit, is invoiced with only its
          name, address and Peppol ID. */}
      <FormField label={t`VAT number`} htmlFor="party-vatNumber" optional error={errors.vatNumber}>
        <Input
          id="party-vatNumber"
          value={party.vatNumber || ""}
          onChange={(e) => handleChange("vatNumber", e.target.value)}
          disabled={disabled}
          aria-invalid={!!errors.vatNumber || undefined}
          aria-describedby={describedBy("vatNumber")}
        />
      </FormField>
      <FormField label={t`Street address`} htmlFor="party-street" optional={!required} error={errors.street}>
        <Input
          id="party-street"
          value={party.street || ""}
          onChange={(e) => handleChange("street", e.target.value)}
          required={required}
          disabled={disabled}
          aria-invalid={!!errors.street || undefined}
          aria-describedby={describedBy("street")}
        />
      </FormField>
      <FormField label={t`Address line 2`} htmlFor="party-street2" optional error={errors.street2}>
        <Input
          id="party-street2"
          value={party.street2 || ""}
          onChange={(e) => handleChange("street2", e.target.value)}
          disabled={disabled}
          aria-invalid={!!errors.street2 || undefined}
          aria-describedby={describedBy("street2")}
        />
      </FormField>
      <FormField label={t`Postal code`} htmlFor="party-postalZone" optional={!required} error={errors.postalZone}>
        <Input
          id="party-postalZone"
          value={party.postalZone || ""}
          onChange={(e) => handleChange("postalZone", e.target.value)}
          required={required}
          disabled={disabled}
          aria-invalid={!!errors.postalZone || undefined}
          aria-describedby={describedBy("postalZone")}
        />
      </FormField>
      <FormField label={t`City`} htmlFor="party-city" optional={!required} error={errors.city}>
        <Input
          id="party-city"
          value={party.city || ""}
          onChange={(e) => handleChange("city", e.target.value)}
          required={required}
          disabled={disabled}
          aria-invalid={!!errors.city || undefined}
          aria-describedby={describedBy("city")}
        />
      </FormField>
      <FormField label={t`Country`} htmlFor="party-country" optional={!required} error={errors.country}>
        <Select
          value={party.country || ""}
          onValueChange={(value) => handleChange("country", value as string)}
          disabled={disabled}
        >
          <SelectTrigger
            id="party-country"
            className="w-full"
            aria-invalid={!!errors.country || undefined}
            aria-describedby={describedBy("country")}
          >
            <SelectValue placeholder={t`Select country`} />
          </SelectTrigger>
          <SelectContent>
            {countryOptions.map((country) => (
              <SelectItem key={country.code} value={country.code}>
                {country.flag} {regionDisplayName(regionNames, country.code, country.name)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
    </FormGrid>
  );
}
