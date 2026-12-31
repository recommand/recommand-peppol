import { usePermissionChecker } from "@core/hooks/user";
import { useState, useEffect } from "react";
import { Button } from "@core/components/ui/button";
import { Input } from "@core/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/components/ui/select";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { toast } from "@core/components/ui/sonner";
import { ConfirmDialog } from "@core/components/confirm-dialog";
import { FormField, FormGrid } from "@core/components/form-section";
import { Section } from "@core/components/section";
import { Pencil, Trash2, ArrowRightLeft } from "lucide-react";
import { rc } from "@recommand/lib/client";
import type { CompanyIdentifiers } from "@peppol/api/companies/identifiers";
import type { CompanyIdentifier } from "@peppol/data/company-identifiers";
import type { ParticipantMigration } from "@peppol/data/participant-migrations";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useTranslation } from "@core/hooks/use-translation";
import { useDateFormat } from "@core/hooks/use-date-format";
import { getPlayground, type PlaygroundType } from "@peppol/lib/client/playgrounds";
import { shouldInteractWithPeppolNetwork } from "@peppol/utils/playground";
import { schemeOptionLabel, useSchemeName } from "@peppol/components/companies/scheme-names";
import { InlineForm, InlineList, InlineListItem } from "@peppol/components/companies/inline-list";

const client = rc<CompanyIdentifiers>("peppol");

type CompanyIdentifiersManagerProps = {
    teamId: string;
    companyId: string;
    /**
     * Whether the company receives documents. A company that does not yet can still take
     * a migration key: it is used when the company is registered as a recipient.
     */
    isSmpRecipient?: boolean;
    /**
     * Whether the company's identifiers are currently registered on the SMP. Until then, for
     * example while a strict team's identity check is still open, an identifier in this list
     * may still be published by another provider and can be taken over with a migration key.
     * Once published here there is nothing to migrate, so the per-identifier action is hidden.
     */
    publishedOnSmp?: boolean;
    /** Leaves out the section's frame and title, for a flow that brings its own, such as the company wizard. */
    embedded?: boolean;
    /** Called after an identifier was added, changed or deleted. */
    onChange?: () => void;
    /** Called with the identifiers each time the list is loaded. */
    onLoad?: (identifiers: CompanyIdentifier[]) => void;
};

type IdentifierFormData = {
    scheme: string;
    identifier: string;
    migrationKey: string;
};

type MigrationState = Pick<ParticipantMigration, "id" | "direction" | "status" | "errorMessage">;

const emptyForm: IdentifierFormData = { scheme: "", identifier: "", migrationKey: "" };

/** The message of a failed request, without the "Error:" a thrown error reads with in a template. */
function errorMessage(error: unknown): string {
    return (error instanceof Error ? error.message : String(error)).trim();
}

export function CompanyIdentifiersManager({ teamId, companyId, isSmpRecipient = true, publishedOnSmp = true, embedded = false, onChange, onLoad }: CompanyIdentifiersManagerProps) {
    const { t } = useTranslation();
    const { format } = useDateFormat();
    const schemeName = useSchemeName();
    const hasPermission = usePermissionChecker();
    const canWrite = hasPermission("exchange.identifiers.write");
    const [identifiers, setIdentifiers] = useState<CompanyIdentifier[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isAdding, setIsAdding] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [formData, setFormData] = useState<IdentifierFormData>(emptyForm);
    const [editFormData, setEditFormData] = useState<IdentifierFormData>(emptyForm);
    // The identifier whose migration key form is open, and the key typed into it.
    const [migratingId, setMigratingId] = useState<string | null>(null);
    const [migrationKey, setMigrationKey] = useState("");
    // The newest migration per identifier, so a stored or refused key stays visible.
    const [latestMigrations, setLatestMigrations] = useState<Record<string, MigrationState>>({});
    // The schemes this company's Peppol registration accepts; null when any scheme goes.
    const [supportedSchemes, setSupportedSchemes] = useState<string[] | null>(null);
    const restricted = supportedSchemes !== null;
    const defaultScheme = supportedSchemes?.length === 1 ? supportedSchemes[0] : "";
    // The team's playground settings, looked up for the team this list belongs to. Until
    // they are known, migration controls stay hidden rather than flash in a playground.
    const [playground, setPlayground] = useState<PlaygroundType | null | undefined>(undefined);
    // A restricted scheme list means a partner SMP publishes this company, and partner SMPs have no migration keys.
    // A playground off the test network registers nothing, so there is nothing to take over either.
    const canMigrate = hasPermission("exchange.identifiers.migrate") && !restricted && playground !== undefined && shouldInteractWithPeppolNetwork({ isPlayground: playground?.isPlayground, useTestNetwork: playground?.useTestNetwork });
    // A new identifier is never ours yet; an existing one only needs a key while the company is not published.
    const canMigrateExisting = canMigrate && !publishedOnSmp;

    useEffect(() => {
        fetchIdentifiers();
        fetchSupportedSchemes();
    }, [teamId, companyId]);

    useEffect(() => {
        setPlayground(undefined);
        getPlayground(teamId).then(setPlayground);
    }, [teamId]);

    const fetchSupportedSchemes = async () => {
        try {
            const response = await client[":teamId"]["companies"][":companyId"]["identifiers"]["schemes"].$get({
                param: { teamId, companyId },
            });
            const json = await response.json();
            if (json.success) {
                setSupportedSchemes(json.supportedSchemes);
            }
        } catch (error) {
            console.error("Error fetching supported identifier schemes:", error);
        }
    };

    const fetchIdentifiers = async () => {
        try {
            const response = await client[":teamId"]["companies"][":companyId"]["identifiers"].$get({
                param: { teamId, companyId },
            });
            const json = await response.json();

            if (!json.success) {
                toast.error(stringifyActionFailure(json.errors));
                return;
            }

            const loaded = (json.identifiers || []).map(id => ({
                ...id,
                createdAt: new Date(id.createdAt),
                updatedAt: new Date(id.updatedAt),
            }));
            setIdentifiers(loaded);
            onLoad?.(loaded);
            fetchLatestMigrations(loaded.map((identifier) => identifier.id));
        } catch (error) {
            console.error("Error fetching identifiers:", error);
            toast.error(t`Failed to load Peppol identifiers: ${errorMessage(error)}`);
        } finally {
            setIsLoading(false);
        }
    };

    const fetchLatestMigrations = async (identifierIds: string[]) => {
        const entries = await Promise.all(identifierIds.map(async (identifierId): Promise<[string, MigrationState] | null> => {
            try {
                const response = await client[":teamId"]["companies"][":companyId"]["identifiers"][":identifierId"]["migrations"].$get({
                    param: { teamId, companyId, identifierId },
                });
                const json = await response.json();
                const latest = json.success ? json.migrations[0] : undefined;
                return latest ? [identifierId, latest] : null;
            } catch (error) {
                console.error("Error fetching identifier migrations:", error);
                return null;
            }
        }));
        setLatestMigrations(Object.fromEntries(entries.filter((entry): entry is [string, MigrationState] => entry !== null)));
    };

    const handleMigrate = async (identifierId: string) => {
        if (!migrationKey.trim()) {
            toast.error(t`Migration key is required`);
            return;
        }

        try {
            setIsSubmitting(true);
            const response = await client[":teamId"]["companies"][":companyId"]["identifiers"][":identifierId"]["migration"].$post({
                param: { teamId, companyId, identifierId },
                json: { migrationKey: migrationKey.trim() },
            });

            const json = await response.json();
            if (!json.success) {
                throw new Error(stringifyActionFailure(json.errors));
            }

            if (json.migration.status === "completed") {
                toast.success(t`Peppol ID moved to Recommand`);
            } else if (!isSmpRecipient) {
                toast.success(t`Migration key stored. It is used as soon as you register the company as a recipient and, where required, the company is verified.`);
            } else {
                toast.success(t`Migration key stored. It is used as soon as the company is verified and registered.`);
            }
            setMigratingId(null);
            setMigrationKey("");
        } catch (error) {
            toast.error(t`Failed to migrate identifier: ${errorMessage(error)}`);
        } finally {
            setIsSubmitting(false);
            fetchIdentifiers();
        }
    };

    const startMigrate = (identifierId: string) => {
        setEditingId(null);
        setMigratingId(identifierId);
        setMigrationKey("");
    };

    const cancelMigrate = () => {
        setMigratingId(null);
        setMigrationKey("");
    };

    const migrationStatus = (identifierId: string) => {
        const latest = latestMigrations[identifierId];
        if (!latest || latest.direction !== "inbound") {
            return null;
        }
        if (latest.status === "pending") {
            return <p className="text-xs text-warning-foreground">{t`Migration key stored and waiting for the company's registration.`}</p>;
        }
        if (latest.status === "failed") {
            return <p className="text-xs text-destructive">{t`Migration failed: ${latest.errorMessage ?? ""}`}</p>;
        }
        return null;
    };

    const handleAdd = async () => {
        if (!formData.scheme.trim()) {
            toast.error(t`Scheme is required`);
            return;
        }
        if (!formData.identifier.trim()) {
            toast.error(t`Identifier is required`);
            return;
        }

        try {
            setIsSubmitting(true);
            const key = formData.migrationKey.trim();
            const response = await client[":teamId"]["companies"][":companyId"]["identifiers"].$post({
                param: { teamId, companyId },
                json: {
                    scheme: formData.scheme,
                    identifier: formData.identifier,
                    ...(canMigrate && key ? { migrationKey: key } : {}),
                },
            });

            const json = await response.json();
            if (!json.success) {
                throw new Error(stringifyActionFailure(json.errors));
            }

            toast.success(t`Peppol ID added successfully`);
            setFormData(emptyForm);
            setIsAdding(false);
            onChange?.();
        } catch (error) {
            toast.error(t`Failed to add Peppol ID: ${errorMessage(error)}`);
        } finally {
            setIsSubmitting(false);
            fetchIdentifiers();
        }
    };

    const handleEdit = async () => {
        if (!editingId) {
            toast.error(t`No identifier selected for editing`);
            return;
        }
        if (!editFormData.scheme.trim()) {
            toast.error(t`Scheme is required`);
            return;
        }
        if (!editFormData.identifier.trim()) {
            toast.error(t`Identifier is required`);
            return;
        }

        try {
            setIsSubmitting(true);
            const response = await client[":teamId"]["companies"][":companyId"]["identifiers"][":identifierId"].$put({
                param: { teamId, companyId, identifierId: editingId },
                json: { scheme: editFormData.scheme, identifier: editFormData.identifier },
            });

            const json = await response.json();
            if (!json.success) {
                throw new Error(stringifyActionFailure(json.errors));
            }

            toast.success(t`Peppol ID updated successfully`);
            setEditingId(null);
            setEditFormData(emptyForm);
            onChange?.();
        } catch (error) {
            toast.error(t`Failed to update Peppol ID: ${errorMessage(error)}`);
        } finally {
            setIsSubmitting(false);
            fetchIdentifiers();
        }
    };

    const handleDelete = async (identifierId: string) => {
        const response = await client[":teamId"]["companies"][":companyId"]["identifiers"][":identifierId"].$delete({
            param: { teamId, companyId, identifierId },
        });
        const json = await response.json();
        if (!json.success) {
            throw new Error(stringifyActionFailure(json.errors));
        }
        toast.success(t`Peppol ID deleted successfully`);
        await fetchIdentifiers();
        onChange?.();
    };

    const startEdit = (identifier: CompanyIdentifier) => {
        setMigratingId(null);
        setIsAdding(false);
        setEditingId(identifier.id);
        setEditFormData({
            scheme: identifier.scheme,
            identifier: identifier.identifier,
            migrationKey: "",
        });
    };

    const cancelEdit = () => {
        setEditingId(null);
        setEditFormData(emptyForm);
    };

    const startAdd = () => {
        setEditingId(null);
        setMigratingId(null);
        setFormData({ ...emptyForm, scheme: defaultScheme });
        setIsAdding(true);
    };

    const cancelAdd = () => {
        setIsAdding(false);
        setFormData(emptyForm);
    };

    const schemeField = (id: string, value: string, onValueChange: (scheme: string) => void, current?: string) =>
        restricted ? (
            <Select value={value} onValueChange={(scheme) => onValueChange(scheme as string)}>
                <SelectTrigger id={id} className="w-full font-mono">
                    <SelectValue placeholder={t`Select a scheme`} />
                </SelectTrigger>
                <SelectContent>
                    {[...supportedSchemes, ...(current && !supportedSchemes.includes(current) ? [current] : [])].map((scheme) => (
                        <SelectItem key={scheme} value={scheme}>
                            {schemeOptionLabel(scheme, schemeName(scheme))}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        ) : (
            <Input
                id={id}
                className="font-mono"
                value={value}
                onChange={(event) => onValueChange(event.target.value)}
                inputMode="numeric"
                autoComplete="off"
                required
            />
        );

    const publicationStatus = !isSmpRecipient ? (
        <StatusLabel shape="unknown" className="shrink-0 font-normal text-muted-foreground">
            {t`Not in SMP`}
        </StatusLabel>
    ) : publishedOnSmp ? (
        <StatusLabel shape="filled" tone="normal" className="shrink-0 font-normal">
            {t`In SMP`}
        </StatusLabel>
    ) : (
        <StatusLabel shape="half" tone="normal" className="shrink-0 font-normal">
            {t`SMP pending`}
        </StatusLabel>
    );

    const addForm = isAdding && (
        <div className="rounded-md border p-4">
            <InlineForm onSubmit={handleAdd} onCancel={cancelAdd} isPending={isSubmitting}>
                <FormGrid>
                    <FormField
                        label={t`Scheme`}
                        htmlFor="add-identifier-scheme"
                        help={
                            restricted
                                ? t`The Peppol registration of this company only accepts the schemes listed.`
                                : t`Common schemes: 0208 (Belgium), 0106 (Netherlands), 0225 (France), 9930 (Germany, VAT number)`
                        }
                    >
                        {schemeField("add-identifier-scheme", formData.scheme, (scheme) => setFormData({ ...formData, scheme }))}
                    </FormField>
                    <FormField label={t`Identifier`} htmlFor="add-identifier-value">
                        <Input
                            id="add-identifier-value"
                            className="font-mono"
                            value={formData.identifier}
                            onChange={(event) => setFormData({ ...formData, identifier: event.target.value })}
                            autoComplete="off"
                            required
                        />
                    </FormField>
                    {canMigrate && (
                        <FormField
                            label={t`Migration key`}
                            htmlFor="add-identifier-migration-key"
                            optional
                            className="sm:col-span-2"
                            help={
                                isSmpRecipient
                                    ? t`Moving this identifier from another Peppol provider? Ask them for a migration key and enter it here. The identifier then moves to Recommand without a gap in reception.`
                                    : t`Want to receive through Recommand on an identifier another Peppol provider holds? Ask them for a migration key and enter it here. It is used when you register the company as a recipient and, where required, the company is verified, so the identifier moves without a gap in reception.`
                            }
                        >
                            <Input
                                id="add-identifier-migration-key"
                                className="font-mono"
                                value={formData.migrationKey}
                                autoComplete="off"
                                aria-describedby="add-identifier-migration-key-help"
                                onChange={(event) => setFormData({ ...formData, migrationKey: event.target.value })}
                            />
                        </FormField>
                    )}
                </FormGrid>
            </InlineForm>
        </div>
    );

    const list = isLoading ? (
        <p className="text-sm text-muted-foreground">{t`Loading...`}</p>
    ) : identifiers.length === 0 ? (
        !isAdding && <p className="text-sm text-muted-foreground">{t`No Peppol identifiers yet.`}</p>
    ) : (
        <InlineList>
            {identifiers.map((identifier) => {
                const peppolId = `${identifier.scheme}:${identifier.identifier}`;
                if (editingId === identifier.id) {
                    return (
                        <InlineListItem key={identifier.id}>
                            <InlineForm onSubmit={handleEdit} onCancel={cancelEdit} isPending={isSubmitting}>
                                <FormGrid>
                                    <FormField label={t`Scheme`} htmlFor={`edit-identifier-scheme-${identifier.id}`}>
                                        {schemeField(
                                            `edit-identifier-scheme-${identifier.id}`,
                                            editFormData.scheme,
                                            (scheme) => setEditFormData({ ...editFormData, scheme }),
                                            identifier.scheme,
                                        )}
                                    </FormField>
                                    <FormField label={t`Identifier`} htmlFor={`edit-identifier-value-${identifier.id}`}>
                                        <Input
                                            id={`edit-identifier-value-${identifier.id}`}
                                            className="font-mono"
                                            value={editFormData.identifier}
                                            onChange={(event) => setEditFormData({ ...editFormData, identifier: event.target.value })}
                                            autoComplete="off"
                                            required
                                        />
                                    </FormField>
                                </FormGrid>
                            </InlineForm>
                        </InlineListItem>
                    );
                }
                if (migratingId === identifier.id) {
                    return (
                        <InlineListItem key={identifier.id}>
                            <InlineForm
                                onSubmit={() => handleMigrate(identifier.id)}
                                onCancel={cancelMigrate}
                                isPending={isSubmitting}
                                submitLabel={t`Move to Recommand`}
                            >
                                <span className="font-mono text-xs">{peppolId}</span>
                                <FormField
                                    label={t`Migration key`}
                                    htmlFor={`migration-key-${identifier.id}`}
                                    help={
                                        isSmpRecipient
                                            ? t`Enter the migration key your current Peppol provider issued for this identifier. The registration moves to Recommand without a gap in reception.`
                                            : t`Enter the migration key your current Peppol provider issued for this identifier. It is used when you register the company as a recipient and, where required, the company is verified, so the identifier moves to Recommand without a gap in reception.`
                                    }
                                >
                                    <Input
                                        id={`migration-key-${identifier.id}`}
                                        className="font-mono"
                                        value={migrationKey}
                                        autoComplete="off"
                                        aria-describedby={`migration-key-${identifier.id}-help`}
                                        onChange={(event) => setMigrationKey(event.target.value)}
                                        required
                                    />
                                </FormField>
                            </InlineForm>
                        </InlineListItem>
                    );
                }
                const name = schemeName(identifier.scheme);
                // The date says nothing while the company is being set up, where every identifier is new.
                const details = [name, embedded ? null : t`updated ${format(identifier.updatedAt, "date")}`].filter(Boolean).join(" · ");
                return (
                    <InlineListItem key={identifier.id}>
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="truncate font-mono text-xs" title={peppolId}>
                                {peppolId}
                            </span>
                            {details && <span className="text-xs text-muted-foreground">{details}</span>}
                            {restricted && !supportedSchemes.includes(identifier.scheme) && (
                                <p className="text-xs text-destructive">
                                    {t`This scheme is not accepted by the Peppol registration of this company. Remove or change this identifier.`}
                                </p>
                            )}
                            {migrationStatus(identifier.id)}
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                            {publicationStatus}
                            <div className="flex items-center gap-1">
                                {canMigrateExisting && (
                                    <Button
                                        variant="ghost"
                                        size="icon-sm"
                                        onClick={() => startMigrate(identifier.id)}
                                        aria-label={t`Move ${peppolId} to Recommand`}
                                        title={t`Move to Recommand`}
                                    >
                                        <ArrowRightLeft />
                                    </Button>
                                )}
                                {canWrite && (
                                    <Button
                                        variant="ghost"
                                        size="icon-sm"
                                        onClick={() => startEdit(identifier)}
                                        aria-label={t`Edit ${peppolId}`}
                                        title={t`Edit`}
                                    >
                                        <Pencil />
                                    </Button>
                                )}
                                {hasPermission("exchange.identifiers.delete") && (
                                    <ConfirmDialog
                                        title={t`Delete Peppol ID`}
                                        description={
                                            isSmpRecipient
                                                ? t`${peppolId} is removed from the Peppol registration of this company in the SMP. Documents sent to it no longer reach the company through Recommand.`
                                                : t`${peppolId} is removed from this company.`
                                        }
                                        confirmButtonText={t`Delete Peppol ID`}
                                        onConfirm={() => handleDelete(identifier.id)}
                                        trigger={
                                            <Button
                                                variant="ghost-destructive"
                                                size="icon-sm"
                                                aria-label={t`Delete ${peppolId}`}
                                                title={t`Delete`}
                                            >
                                                <Trash2 />
                                            </Button>
                                        }
                                    />
                                )}
                            </div>
                        </div>
                    </InlineListItem>
                );
            })}
        </InlineList>
    );

    const addButton = canWrite && !isAdding && (
        <Button variant="outline" size="sm" onClick={startAdd} disabled={isLoading}>
            {t`Add Peppol ID`}
        </Button>
    );

    if (embedded) {
        return (
            <div className="flex flex-col gap-3">
                {addForm}
                {list}
                {addButton && <div>{addButton}</div>}
            </div>
        );
    }

    return (
        <Section
            title={t`Peppol identifiers`}
            description={t`Peppol identifiers identify your company on the Peppol network.`}
            action={addButton}
        >
            {addForm}
            {list}
        </Section>
    );
}
