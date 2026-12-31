import { ConfirmDialog } from "@core/components/confirm-dialog";
import { FormField, FormGrid, FormLabel, fieldLabelClassName } from "@core/components/form-section";
import { SidePanel } from "@core/components/side-panel";
import { Button } from "@core/components/ui/button";
import { Input } from "@core/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/components/ui/select";
import { toast } from "@core/components/ui/sonner";
import { Spinner } from "@core/components/ui/spinner";
import { useDateFormat } from "@core/hooks/use-date-format";
import { useTranslation } from "@core/hooks/use-translation";
import { createRegionNames, regionDisplayName, sortByRegionDisplayName } from "@core/lib/regions";
import { DocumentLabelPicker } from "@peppol/components/document-label-picker";
import { LabelBadge } from "@peppol/components/label-badge";
import type { Label } from "@peppol/types/label";
import { COUNTRIES } from "@peppol/utils/countries";
import { X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

export type AddressBook = "customers" | "suppliers";

export type AddressBookLabel = { id: string; name: string; colorHex: string };

/** A customer or supplier as the API returns it; the address and contact fields are a customer's only. */
export type AddressBookEntry = {
  id: string;
  externalId: string | null;
  name: string;
  vatNumber: string | null;
  enterpriseNumber?: string | null;
  peppolAddresses: string[];
  address?: string;
  city?: string;
  postalCode?: string;
  country?: string;
  email?: string | null;
  phone?: string | null;
  labels?: AddressBookLabel[];
  createdAt: string;
};

export type AddressBookEntryInput = {
  name: string;
  externalId: string | null;
  vatNumber: string | null;
  peppolAddresses: string[];
  // A customer also has what a document needs to name it as a party; a
  // supplier is only identified, and can carry labels.
  enterpriseNumber: string | null;
  address: string;
  city: string;
  postalCode: string;
  country: string;
  email: string | null;
  phone: string | null;
  labelIds: string[];
};

type FormValue = {
  name: string;
  externalId: string;
  vatNumber: string;
  enterpriseNumber: string;
  peppolAddresses: string[];
  address: string;
  city: string;
  postalCode: string;
  country: string;
  email: string;
  phone: string;
  labelIds: string[];
};

const DEFAULT_COUNTRY = "BE";

function toFormValue(entry: AddressBookEntry | null): FormValue {
  return {
    name: entry?.name ?? "",
    externalId: entry?.externalId ?? "",
    vatNumber: entry?.vatNumber ?? "",
    enterpriseNumber: entry?.enterpriseNumber ?? "",
    peppolAddresses: entry?.peppolAddresses ?? [],
    address: entry?.address ?? "",
    city: entry?.city ?? "",
    postalCode: entry?.postalCode ?? "",
    country: entry?.country || DEFAULT_COUNTRY,
    email: entry?.email ?? "",
    phone: entry?.phone ?? "",
    labelIds: (entry?.labels ?? []).map((label) => label.id),
  };
}

function isSameForm(a: FormValue, b: FormValue) {
  const sameText = (["name", "externalId", "vatNumber", "enterpriseNumber", "address", "city", "postalCode", "country", "email", "phone"] as const).every(
    (key) => a[key].trim() === b[key].trim()
  );
  const sameAddresses =
    a.peppolAddresses.length === b.peppolAddresses.length &&
    a.peppolAddresses.every((address, index) => address.trim() === b.peppolAddresses[index].trim());
  const sameLabels = a.labelIds.length === b.labelIds.length && a.labelIds.every((id) => b.labelIds.includes(id));
  return sameText && sameAddresses && sameLabels;
}

function toInput(value: FormValue): AddressBookEntryInput {
  const orNull = (text: string) => text.trim() || null;
  return {
    name: value.name.trim(),
    externalId: orNull(value.externalId),
    vatNumber: orNull(value.vatNumber),
    enterpriseNumber: orNull(value.enterpriseNumber),
    peppolAddresses: value.peppolAddresses.map((address) => address.trim()).filter(Boolean),
    address: value.address.trim(),
    city: value.city.trim(),
    postalCode: value.postalCode.trim(),
    country: value.country,
    email: orNull(value.email),
    phone: orNull(value.phone),
    labelIds: value.labelIds,
  };
}

type AddressBookPanelProps = {
  book: AddressBook;
  /** The entry to show and edit, or null for a new one. */
  entry: AddressBookEntry | null;
  /** The team's labels, to choose a supplier's labels from. */
  labels?: Label[];
  onClose: () => void;
  /** Saves the entry and resolves to it as saved; throws when it could not be saved. */
  onSave: (input: AddressBookEntryInput) => Promise<AddressBookEntry>;
  /** Deletes the entry; throws when it could not be deleted. Left out for who can't. */
  onDelete?: () => Promise<unknown>;
  /** Whether the user can change the entry; without it the panel only shows it. */
  canEdit: boolean;
  /** Whether the user can see the team's labels, to choose from. */
  canPickLabels: boolean;
  onDirtyChange: (isDirty: boolean) => void;
};

/** A customer or supplier, to view and edit next to the list; also the form for a new one. */
export function AddressBookPanel({
  book,
  entry,
  labels = [],
  onClose,
  onSave,
  onDelete,
  canEdit,
  canPickLabels,
  onDirtyChange,
}: AddressBookPanelProps) {
  const { t, language } = useTranslation();
  const { format } = useDateFormat();
  const isCustomer = book === "customers";
  const initial = useMemo(() => toFormValue(entry), [entry]);
  const [value, setValue] = useState<FormValue>(initial);
  const [isSaving, setIsSaving] = useState(false);
  const regionNames = useMemo(() => createRegionNames(language), [language]);
  const countryOptions = useMemo(() => sortByRegionDisplayName(COUNTRIES, regionNames), [regionNames]);

  const isDirty = !isSameForm(value, initial);

  useEffect(() => {
    onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const set = (updates: Partial<FormValue>) => setValue((current) => ({ ...current, ...updates }));
  const hasRequired = isCustomer
    ? Boolean(value.name.trim() && value.address.trim() && value.city.trim() && value.postalCode.trim() && value.country)
    : Boolean(value.name.trim());
  const canSave = hasRequired && (!entry || isDirty) && !isSaving;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    setIsSaving(true);
    try {
      const saved = await onSave(toInput(value));
      if (entry) setValue(toFormValue(saved));
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : isCustomer ? t`Failed to save customer` : t`Failed to save supplier`);
    } finally {
      setIsSaving(false);
    }
  };

  const formId = "address-book-panel-form";
  const typeLabel = isCustomer ? t`Customer` : t`Supplier`;
  const chosenLabels = value.labelIds.map(
    (id) =>
      labels.find((label) => label.id === id) ??
      entry?.labels?.find((label) => label.id === id) ?? { id, name: id, colorHex: "transparent" }
  );

  return (
    <SidePanel
      eyebrow={<span className={fieldLabelClassName}>{typeLabel}</span>}
      title={value.name.trim() || entry?.name || (isCustomer ? t`New customer` : t`New supplier`)}
      subtitle={
        entry ? (
          <>
            <span className="font-mono">{entry.id}</span>
            {" · "}
            {t`created ${format(entry.createdAt, "date")}`}
          </>
        ) : isCustomer ? (
          t`Pick a saved customer when you send a document to fill in the recipient.`
        ) : (
          t`Suppliers are shared by every company in this team.`
        )
      }
      onClose={onClose}
      footer={
        canEdit && (
          <>
            <Button type="submit" form={formId} size="sm" disabled={!canSave}>
              {isSaving && <Spinner aria-hidden />}
              {entry ? t`Save` : isCustomer ? t`Create customer` : t`Create supplier`}
            </Button>
            {!entry && (
              <Button variant="outline" size="sm" onClick={onClose}>
                {t`Cancel`}
              </Button>
            )}
          </>
        )
      }
      footerEnd={
        entry &&
        onDelete && (
          <ConfirmDialog
            title={isCustomer ? t`Delete customer` : t`Delete supplier`}
            description={
              isCustomer
                ? t`"${entry.name}" is removed from your customers. Documents stay as they are. This cannot be undone.`
                : t`"${entry.name}" is removed from your suppliers. Documents stay as they are. This cannot be undone.`
            }
            confirmButtonText={isCustomer ? t`Delete customer` : t`Delete supplier`}
            onConfirm={onDelete}
            trigger={
              <Button variant="destructive" size="sm">
                {t`Delete`}
              </Button>
            }
          />
        )
      }
    >
      <form id={formId} onSubmit={handleSubmit}>
        <fieldset className="min-w-0" disabled={!canEdit}>
          <FormGrid>
            <FormField label={t`Name`} htmlFor="entry-name" className="sm:col-span-2">
              <Input id="entry-name" value={value.name} onChange={(event) => set({ name: event.target.value })} required autoComplete="off" />
            </FormField>
            <FormField label={t`VAT number`} htmlFor="entry-vat" optional className="sm:col-span-2">
              <Input
                id="entry-vat"
                value={value.vatNumber}
                onChange={(event) => set({ vatNumber: event.target.value })}
                className="font-mono md:text-xs"
                autoComplete="off"
              />
            </FormField>
            {isCustomer && (
              <FormField label={t`Enterprise number`} htmlFor="entry-enterprise" optional className="sm:col-span-2">
                <Input
                  id="entry-enterprise"
                  value={value.enterpriseNumber}
                  onChange={(event) => set({ enterpriseNumber: event.target.value })}
                  className="font-mono md:text-xs"
                  autoComplete="off"
                />
              </FormField>
            )}

            <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
              <div className="flex items-center justify-between gap-3">
                <FormLabel optional>{t`Peppol IDs`}</FormLabel>
                {canEdit && (
                  <Button type="button" variant="outline" size="sm" onClick={() => set({ peppolAddresses: [...value.peppolAddresses, ""] })}>
                    {t`Add`}
                  </Button>
                )}
              </div>
              {value.peppolAddresses.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t`No Peppol IDs added yet.`}</p>
              ) : (
                value.peppolAddresses.map((address, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the rows have no identity but their position.
                  <div key={index} className="flex items-center gap-2">
                    <Input
                      value={address}
                      onChange={(event) =>
                        set({ peppolAddresses: value.peppolAddresses.map((current, i) => (i === index ? event.target.value : current)) })
                      }
                      aria-label={t`Peppol ID`}
                      aria-describedby="entry-peppol-ids-help"
                      className="font-mono md:text-xs"
                      autoComplete="off"
                    />
                    {canEdit && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t`Remove Peppol ID`}
                        title={t`Remove Peppol ID`}
                        onClick={() => set({ peppolAddresses: value.peppolAddresses.filter((_, i) => i !== index) })}
                      >
                        <X />
                      </Button>
                    )}
                  </div>
                ))
              )}
              <p id="entry-peppol-ids-help" className="text-xs text-muted-foreground">
                {t`Each as scheme:identifier, such as 0208:0123456789.`}
              </p>
            </div>

            {isCustomer && (
              <>
                <FormField label={t`Street address`} htmlFor="entry-address" className="sm:col-span-2">
                  <Input id="entry-address" value={value.address} onChange={(event) => set({ address: event.target.value })} required />
                </FormField>
                <FormField label={t`Postal code`} htmlFor="entry-postal-code">
                  <Input
                    id="entry-postal-code"
                    value={value.postalCode}
                    onChange={(event) => set({ postalCode: event.target.value })}
                    required
                  />
                </FormField>
                <FormField label={t`City`} htmlFor="entry-city">
                  <Input id="entry-city" value={value.city} onChange={(event) => set({ city: event.target.value })} required />
                </FormField>
                <FormField label={t`Country`} htmlFor="entry-country" className="sm:col-span-2">
                  <Select
                    value={value.country}
                    onValueChange={(country) => set({ country: String(country) })}
                    items={Object.fromEntries(
                      countryOptions.map((country) => [country.code, `${country.flag} ${regionDisplayName(regionNames, country.code, country.name)}`])
                    )}
                  >
                    <SelectTrigger id="entry-country" className="w-full" aria-required>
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
                <FormField label={t`Email`} htmlFor="entry-email" optional className="sm:col-span-2">
                  <Input
                    id="entry-email"
                    type="email"
                    value={value.email}
                    onChange={(event) => set({ email: event.target.value })}
                    placeholder="name@company.com"
                  />
                </FormField>
                <FormField label={t`Phone`} htmlFor="entry-phone" optional className="sm:col-span-2">
                  <Input id="entry-phone" type="tel" value={value.phone} onChange={(event) => set({ phone: event.target.value })} />
                </FormField>
              </>
            )}

            {!isCustomer && (
              <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
                <FormLabel optional>{t`Labels`}</FormLabel>
                <div className="flex flex-wrap items-center gap-1.5">
                  {chosenLabels.map((label) => (
                    <LabelBadge
                      key={label.id}
                      name={label.name}
                      colorHex={label.colorHex}
                      onRemove={
                        canEdit ? () => set({ labelIds: value.labelIds.filter((id) => id !== label.id) }) : undefined
                      }
                    />
                  ))}
                  {!canEdit && chosenLabels.length === 0 && (
                    <span className="text-sm text-muted-foreground">{t`No labels`}</span>
                  )}
                  {canEdit && canPickLabels && (
                    <DocumentLabelPicker
                      labels={labels}
                      assignedLabels={value.labelIds.map((id) => ({ id }))}
                      onAssign={(label) => set({ labelIds: [...value.labelIds, label.id] })}
                      onUnassign={(label) => set({ labelIds: value.labelIds.filter((id) => id !== label.id) })}
                      showAssignedLabels
                      emptyText={t`No labels available`}
                      trigger={
                        <Button type="button" variant="outline" size="sm" aria-describedby="entry-labels-help">
                          {t`Add label`}
                        </Button>
                      }
                    />
                  )}
                </div>
                <p id="entry-labels-help" className="text-xs text-muted-foreground">
                  {t`Incoming invoices and credit notes from this supplier get these labels.`}
                </p>
              </div>
            )}

            <FormField
              label={t`External ID`}
              htmlFor="entry-external-id"
              optional
              help={t`The ID in your own system, such as your accounting software.`}
              className="sm:col-span-2"
            >
              <Input
                id="entry-external-id"
                value={value.externalId}
                onChange={(event) => set({ externalId: event.target.value })}
                aria-describedby="entry-external-id-help"
                className="font-mono md:text-xs"
                autoComplete="off"
              />
            </FormField>
          </FormGrid>
        </fieldset>
      </form>
    </SidePanel>
  );
}
