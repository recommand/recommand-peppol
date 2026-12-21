import { useCallback, useEffect, useState } from "react";
import { Copy, Settings2, Trash2 } from "lucide-react";
import { AsyncButton } from "@core/components/async-button";
import { ConfirmDialog } from "@core/components/confirm-dialog";
import { Section } from "@core/components/section";
import { Button } from "@core/components/ui/button";
import { Checkbox } from "@core/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@core/components/ui/popover";
import { toast } from "@core/components/ui/sonner";
import { Switch } from "@core/components/ui/switch";
import { useHasPermission } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import { InlineList, InlineListItem } from "@peppol/components/companies/inline-list";
import { getDocumentTypeLabel } from "@peppol/lib/client/document-type-labels";
import { type InboundAddress, jsonRequest, type Page, v2Request } from "@peppol/lib/client/intake";
import { type IntakeDocumentType, useIntakeDocumentTypes } from "@peppol/lib/client/use-intake-document-types";
import { PEPPOL_PERMISSIONS } from "@peppol/lib/permission-ids";

/**
 * The email addresses that receive documents for a company: the PDF and XML attachments
 * of every email sent to one are imported for the company.
 */
export function CompanyInboundAddressesManager({ companyId }: { companyId: string }) {
  const { t } = useTranslation();
  const canRead = useHasPermission(PEPPOL_PERMISSIONS.INBOUND_ADDRESSES_READ);
  const canManage = useHasPermission(PEPPOL_PERMISSIONS.INBOUND_ADDRESSES_MANAGE);
  const [addresses, setAddresses] = useState<InboundAddress[] | null>(null);
  const documentTypes = useIntakeDocumentTypes();
  const basePath = `/companies/${companyId}/email/inbound-addresses`;

  const load = useCallback(async () => {
    try {
      const page = await v2Request<Page<InboundAddress>>(`${basePath}?limit=100`);
      setAddresses(page.data);
    } catch (error) {
      toast.error(t`Failed to load inbound email addresses: ${error instanceof Error ? error.message : String(error)}`);
      setAddresses([]);
    }
  }, [basePath, t]);

  useEffect(() => {
    if (canRead) load();
  }, [canRead, load]);

  if (!canRead) {
    return null;
  }

  const run = async (action: () => Promise<unknown>, success: string) => {
    try {
      await action();
      toast.success(success);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      await load();
    }
  };

  const create = () => run(() => v2Request(basePath, jsonRequest("POST", {}, true)), t`Inbound email address created`);
  const update = (address: InboundAddress, changes: { enabled?: boolean; acceptedTypes?: string[] | null }) =>
    run(() => v2Request(`${basePath}/${address.id}`, jsonRequest("PATCH", changes)), t`Inbound email address updated`);
  const remove = (address: InboundAddress) =>
    run(() => v2Request(`${basePath}/${address.id}`, { method: "DELETE" }), t`Inbound email address deleted`);

  // "All supported types" is its own choice (null), which also covers types added later.
  // Leaving it lists every type explicitly, so nothing changes until a type is unchecked.
  const toggleAll = (address: InboundAddress, checked: boolean) =>
    update(address, { acceptedTypes: checked ? null : documentTypes.map((type) => type.key) });

  const toggleType = (address: InboundAddress, type: string, checked: boolean) => {
    const current = address.acceptedTypes ?? [];
    const next = checked ? [...new Set([...current, type])] : current.filter((value) => value !== type);
    if (next.length === 0) {
      toast.error(t`Accept at least one document type`);
      return;
    }
    update(address, { acceptedTypes: next });
  };

  const copy = (address: string) => {
    navigator.clipboard.writeText(address);
    toast.success(t`Email address copied to clipboard`);
  };

  return (
    <Section
      title={t`Inbound email addresses`}
      description={t`Forward invoices, credit notes, orders and delivery notes to one of these addresses. The PDF and XML attachments are processed into incoming documents of this company.`}
      action={
        canManage && (
          <AsyncButton variant="outline" size="sm" onClick={create} disabled={addresses === null}>
            {t`Add email address`}
          </AsyncButton>
        )
      }
    >
      {addresses === null ? (
        <p className="text-sm text-muted-foreground">{t`Loading...`}</p>
      ) : addresses.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t`No inbound email addresses yet.`}</p>
      ) : (
        <InlineList>
          {addresses.map((address) => (
            <InlineListItem key={address.id}>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex min-w-0 items-center gap-1">
                  <span className="truncate text-sm" title={address.address}>
                    {address.address}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => copy(address.address)}
                    aria-label={t`Copy`}
                    title={t`Copy`}
                  >
                    <Copy />
                  </Button>
                </div>
                <span className="text-xs text-muted-foreground">
                  {[
                    address.enabled ? null : t`Disabled`,
                    address.acceptedTypes
                      ? address.acceptedTypes.map((type) => getDocumentTypeLabel(t, type)).join(", ")
                      : t`All supported types`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              {canManage && (
                <div className="flex shrink-0 items-center gap-1">
                  <Switch
                    className="mr-2"
                    checked={address.enabled}
                    onCheckedChange={(enabled) => update(address, { enabled })}
                    aria-label={address.enabled ? t`Disable` : t`Enable`}
                    title={address.enabled ? t`Disable` : t`Enable`}
                  />
                  <Popover>
                    <PopoverTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t`Accepted document types`}
                          title={t`Accepted document types`}
                        />
                      }
                    >
                      <Settings2 />
                    </PopoverTrigger>
                    <PopoverContent className="w-72 space-y-2">
                      <p className="text-sm font-medium">{t`Accepted document types`}</p>
                      <label
                        htmlFor={`accepted-${address.id}-all`}
                        className="flex items-center gap-2 text-sm cursor-pointer"
                      >
                        <Checkbox
                          id={`accepted-${address.id}-all`}
                          checked={address.acceptedTypes === null}
                          disabled={documentTypes.length === 0}
                          onCheckedChange={(checked) => toggleAll(address, checked === true)}
                        />
                        {t`All supported types`}
                      </label>
                      <AcceptedTypeOptions
                        address={address}
                        types={documentTypes.filter((type) => type.aiIntake)}
                        onToggle={toggleType}
                      />
                      {documentTypes.some((type) => !type.aiIntake) && (
                        <p className="text-xs text-muted-foreground pt-1">{t`XML only`}</p>
                      )}
                      <AcceptedTypeOptions
                        address={address}
                        types={documentTypes.filter((type) => !type.aiIntake)}
                        onToggle={toggleType}
                      />
                    </PopoverContent>
                  </Popover>
                  <ConfirmDialog
                    title={t`Delete inbound email address`}
                    description={t`Email sent to this address is refused from now on. The address cannot be used again. Documents already received stay.`}
                    confirmButtonText={t`Delete`}
                    onConfirm={() => remove(address)}
                    trigger={
                      <Button variant="ghost-destructive" size="icon-sm" aria-label={t`Delete`} title={t`Delete`}>
                        <Trash2 />
                      </Button>
                    }
                  />
                </div>
              )}
            </InlineListItem>
          ))}
        </InlineList>
      )}
    </Section>
  );
}

function AcceptedTypeOptions({
  address,
  types,
  onToggle,
}: {
  address: InboundAddress;
  types: IntakeDocumentType[];
  onToggle: (address: InboundAddress, type: string, checked: boolean) => void;
}) {
  const { t } = useTranslation();
  return types.map(({ key }) => (
    <label key={key} htmlFor={`accepted-${address.id}-${key}`} className="flex items-center gap-2 text-sm cursor-pointer pl-6">
      <Checkbox
        id={`accepted-${address.id}-${key}`}
        checked={address.acceptedTypes === null || address.acceptedTypes.includes(key)}
        disabled={address.acceptedTypes === null}
        onCheckedChange={(checked) => onToggle(address, key, checked === true)}
      />
      {getDocumentTypeLabel(t, key)}
    </label>
  ));
}
