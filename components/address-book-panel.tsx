import { SidePanel } from "@core/components/side-panel";
import { Button } from "@core/components/ui/button";
import { Input } from "@core/components/ui/input";
import { Label } from "@core/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/components/ui/select";
import { useTranslation } from "@core/hooks/use-translation";
import { createRegionNames, regionDisplayName, sortByRegionDisplayName } from "@core/lib/regions";
import { COUNTRIES } from "@peppol/utils/countries";
import { Loader2 } from "lucide-react";
import { useMemo, useState } from "react";

export type AddressBookEntryInput = {
  name: string;
  externalId: string | null;
  vatNumber: string | null;
  peppolAddresses: string[];
  // A customer also has what a document needs to name it as a party; a
  // supplier is only identified.
  enterpriseNumber: string | null;
  address: string;
  city: string;
  postalCode: string;
  country: string;
  email: string | null;
  phone: string | null;
};

const emptyEntry: AddressBookEntryInput = {
  name: "",
  externalId: null,
  vatNumber: null,
  peppolAddresses: [],
  enterpriseNumber: null,
  address: "",
  city: "",
  postalCode: "",
  country: "BE",
  email: null,
  phone: null,
};

type AddressBookPanelProps = {
  book: "customers" | "suppliers";
  onClose: () => void;
  /** Resolves to whether the entry was created; the panel stays open when it was not. */
  onCreate: (entry: AddressBookEntryInput) => Promise<boolean>;
};

/** The form for a new customer or supplier, next to the list it is added to. */
export function AddressBookPanel({ book, onClose, onCreate }: AddressBookPanelProps) {
  const { t, language } = useTranslation();
  const isCustomer = book === "customers";
  const [value, setValue] = useState<AddressBookEntryInput>(emptyEntry);
  const [isSaving, setIsSaving] = useState(false);
  const regionNames = useMemo(() => createRegionNames(language), [language]);
  const countryOptions = useMemo(() => sortByRegionDisplayName(COUNTRIES, regionNames), [regionNames]);

  const set = (updates: Partial<AddressBookEntryInput>) => setValue((current) => ({ ...current, ...updates }));
  const hasRequired = isCustomer
    ? Boolean(value.name.trim() && value.address.trim() && value.city.trim() && value.postalCode.trim() && value.country)
    : Boolean(value.name.trim());
  const canSave = hasRequired && !isSaving;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    setIsSaving(true);
    try {
      await onCreate({
        ...value,
        name: value.name.trim(),
        peppolAddresses: value.peppolAddresses.map((address) => address.trim()).filter(Boolean),
      });
    } finally {
      setIsSaving(false);
    }
  };

  const formId = "address-book-panel-form";

  return (
    <SidePanel
      eyebrow={
        <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {isCustomer ? t`Customer` : t`Supplier`}
        </span>
      }
      title={value.name.trim() || (isCustomer ? t`New customer` : t`New supplier`)}
      subtitle={
        isCustomer
          ? t`Pick a saved customer when you send a document to fill in the recipient.`
          : t`Suppliers are shared by every company in this team.`
      }
      onClose={onClose}
      footer={
        <>
          <Button type="submit" form={formId} size="sm" disabled={!canSave}>
            {isSaving && <Loader2 className="animate-spin" />}
            {isCustomer ? t`Create customer` : t`Create supplier`}
          </Button>
          <Button variant="outline" size="sm" onClick={onClose}>
            {t`Cancel`}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Field id="entry-name" label={t`Name *`}>
          <Input id="entry-name" value={value.name} onChange={(event) => set({ name: event.target.value })} required autoComplete="off" />
        </Field>
        <Field id="entry-vat" label={t`VAT Number`}>
          <Input
            id="entry-vat"
            value={value.vatNumber ?? ""}
            onChange={(event) => set({ vatNumber: event.target.value || null })}
            placeholder="BE0123456789"
            className="font-mono md:text-xs"
            autoComplete="off"
          />
        </Field>
        {isCustomer && (
          <Field id="entry-enterprise" label={t`Enterprise Number`}>
            <Input
              id="entry-enterprise"
              value={value.enterpriseNumber ?? ""}
              onChange={(event) => set({ enterpriseNumber: event.target.value || null })}
              placeholder="0123456789"
              className="font-mono md:text-xs"
              autoComplete="off"
            />
          </Field>
        )}

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <Label>{t`Peppol IDs`}</Label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => set({ peppolAddresses: [...value.peppolAddresses, ""] })}
            >
              {t`Add`}
            </Button>
          </div>
          {value.peppolAddresses.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t`No Peppol IDs added yet.`}</p>
          ) : (
            value.peppolAddresses.map((address, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the rows have no identity but their position.
              <div key={index} className="flex gap-2">
                <Input
                  value={address}
                  onChange={(event) =>
                    set({ peppolAddresses: value.peppolAddresses.map((entry, i) => (i === index ? event.target.value : entry)) })
                  }
                  placeholder="0208:0123456789"
                  aria-label={t`Peppol ID`}
                  className="font-mono md:text-xs"
                  autoComplete="off"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => set({ peppolAddresses: value.peppolAddresses.filter((_, i) => i !== index) })}
                >
                  {t`Remove`}
                </Button>
              </div>
            ))
          )}
        </div>

        {isCustomer && (
          <>
            <Field id="entry-address" label={t`Address *`}>
              <Input id="entry-address" value={value.address} onChange={(event) => set({ address: event.target.value })} required />
            </Field>
            <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3">
              <Field id="entry-postal-code" label={t`Postal Code *`}>
                <Input id="entry-postal-code" value={value.postalCode} onChange={(event) => set({ postalCode: event.target.value })} required />
              </Field>
              <Field id="entry-city" label={t`City *`}>
                <Input id="entry-city" value={value.city} onChange={(event) => set({ city: event.target.value })} required />
              </Field>
            </div>
            <Field id="entry-country" label={t`Country *`}>
              <Select
                value={value.country}
                onValueChange={(country) => set({ country: String(country) })}
                items={Object.fromEntries(
                  countryOptions.map((country) => [
                    country.code,
                    `${country.flag} ${regionDisplayName(regionNames, country.code, country.name)}`,
                  ])
                )}
              >
                <SelectTrigger id="entry-country" className="w-full">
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
            </Field>
            <Field id="entry-email" label={t`Email`}>
              <Input
                id="entry-email"
                type="email"
                value={value.email ?? ""}
                onChange={(event) => set({ email: event.target.value || null })}
                placeholder="email@example.com"
              />
            </Field>
            <Field id="entry-phone" label={t`Phone`}>
              <Input id="entry-phone" value={value.phone ?? ""} onChange={(event) => set({ phone: event.target.value || null })} />
            </Field>
          </>
        )}

        <Field id="entry-external-id" label={t`External ID`}>
          <Input
            id="entry-external-id"
            value={value.externalId ?? ""}
            onChange={(event) => set({ externalId: event.target.value || null })}
            placeholder={t`Optional external identifier`}
            className="font-mono md:text-xs"
            autoComplete="off"
          />
        </Field>
      </form>
    </SidePanel>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}
