import {
  Autocomplete,
  AutocompleteContent,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
} from "@core/components/ui/autocomplete";
import { Input } from "@core/components/ui/input";
import { useTranslation } from "@core/hooks/use-translation";
import { createRegionNames, regionDisplayName } from "@core/lib/regions";
import { cn } from "@core/lib/utils";
import { COUNTRIES } from "@peppol/utils/countries";
import type { SchemeSuggestion } from "@peppol/utils/identifiers/scheme-suggestions";
import { useMemo, useState } from "react";

/**
 * The recipient field of Verify recipient. For a number typed without a scheme, or a
 * VAT number with more than one address, it suggests the addresses it could be, each
 * with its country's flag; picking one checks it.
 */
export function RecipientField({
  id,
  value,
  onValueChange,
  suggestions,
  heading,
  onPick,
}: {
  id: string;
  value: string;
  onValueChange: (value: string) => void;
  suggestions: SchemeSuggestion[];
  /** What the suggestions are, above them. */
  heading: string;
  onPick: (address: string) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Autocomplete
      items={suggestions}
      // The suggestions already follow from what is typed, so none are filtered out.
      filter={null}
      value={value}
      onValueChange={(next, details) => {
        // Picking an item runs a check instead of only filling in the field.
        if (details.reason !== "item-press") onValueChange(next);
      }}
      itemToStringValue={(item: SchemeSuggestion) => item.address}
      open={open && suggestions.length > 0}
      onOpenChange={setOpen}
      openOnInputClick
    >
      <AutocompleteInput
        id={id}
        render={<Input />}
        placeholder="0208:0123456789"
        className="font-mono"
        autoComplete="off"
        spellCheck={false}
      />
      <AutocompleteContent className="min-w-80">
        <p className="border-b px-3 py-2 text-xs text-muted-foreground">{heading}</p>
        <AutocompleteList className="max-h-80">
          {(item: SchemeSuggestion) => (
            <AutocompleteItem
              key={item.address}
              value={item}
              onClick={() => {
                setOpen(false);
                onPick(item.address);
              }}
              className="gap-3"
            >
              <SuggestionFlag country={item.country} />
              <SuggestionText suggestion={item} />
            </AutocompleteItem>
          )}
        </AutocompleteList>
      </AutocompleteContent>
    </Autocomplete>
  );
}

/** The country and kind of number a suggestion would be, over its address. */
export function SuggestionText({ suggestion }: { suggestion: SchemeSuggestion }) {
  const { t, language } = useTranslation();
  const regionNames = useMemo(() => createRegionNames(language), [language]);
  const country = suggestion.country ? COUNTRIES.find((info) => info.code === suggestion.country) : null;
  const kind = (() => {
    switch (suggestion.kind) {
      case "enterprise-number":
        return t`Enterprise number`;
      case "vat-number":
        return t`VAT number`;
      case "gln":
        return t`GLN`;
      case "derived":
        switch (suggestion.scheme) {
          case "0216":
            return t`OVT code`;
          case "0240":
            return t`Matricule`;
          case "0246":
            return t`GEBA`;
          case "9922":
            return t`VAT number`;
          default:
            return t`Scheme ${suggestion.scheme}`;
        }
    }
  })();
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate">
        {country ? regionDisplayName(regionNames, country.code, country.name) : t`International`}
        <span className="text-muted-foreground">{` · ${kind}`}</span>
      </span>
      <span className="truncate text-xs text-muted-foreground">
        <span className="font-mono">{suggestion.address}</span>
        {suggestion.checkDigits === "none" && ` · ${t`no check digit`}`}
        {suggestion.checkDigits === "wrong" && ` · ${t`check digits do not fit`}`}
      </span>
    </span>
  );
}

export function SuggestionFlag({ country, className }: { country: string | null; className?: string }) {
  const flag = country ? COUNTRIES.find((info) => info.code === country)?.flag : null;
  return (
    <span className={cn("w-5 shrink-0 text-center", className)} aria-hidden>
      {flag ?? "🌐"}
    </span>
  );
}
