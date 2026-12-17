import { usePermissionChecker } from "@core/hooks/user";
import { useState, useEffect } from "react";
import { Button } from "@core/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/components/ui/select";
import { Textarea } from "@core/components/ui/textarea";
import { toast } from "@core/components/ui/sonner";
import { ConfirmDialog } from "@core/components/confirm-dialog";
import { FormField } from "@core/components/form-section";
import { Section } from "@core/components/section";
import { Pencil, Trash2 } from "lucide-react";
import { rc } from "@recommand/lib/client";
import type { CompanyDocumentTypes } from "@peppol/api/companies/document-types";
import type { ReceivingCapabilities } from "@peppol/api/receiving-capabilities";
import type { CompanyDocumentType } from "@peppol/data/company-document-types";
import type { ReceivingCapability } from "@peppol/utils/type-repository/peppol";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useTranslation } from "@core/hooks/use-translation";
import { useDateFormat } from "@core/hooks/use-date-format";
import { InlineForm, InlineList, InlineListItem } from "@peppol/components/companies/inline-list";

const client = rc<CompanyDocumentTypes>("peppol");
const receivingCapabilitiesClient = rc<ReceivingCapabilities>("peppol");

type CompanyDocumentTypesManagerProps = {
    teamId: string;
    companyId: string;
    /** Called after a document type was added, changed or deleted. */
    onChange?: () => void;
};

type DocumentTypeFormData = {
    docTypeId: string;
    processId: string;
};

const emptyForm: DocumentTypeFormData = { docTypeId: "", processId: "" };

/** The message of a failed request, without the "Error:" a thrown error reads with in a template. */
function errorMessage(error: unknown): string {
    return (error instanceof Error ? error.message : String(error)).trim();
}

const sameDocumentType = (left: DocumentTypeFormData, right: DocumentTypeFormData) =>
    left.docTypeId === right.docTypeId && left.processId === right.processId;

// The words that name what a preset carries, as opposed to its standard or variant.
const DOCUMENT_KIND = /\b(?:Invoice \+ Credit Note|Credit Note|Invoice)\b(?! (?:Lifecycle|Response))/;

/**
 * Orders presets by their standard, such as Peppol BIS Billing 3.0 or XRechnung 3.0 UBL,
 * alphabetically, and within a standard the invoice before the credit note.
 */
export function comparePresets(left: ReceivingCapability, right: ReceivingCapability): number {
    const standard = (title: string) => title.replace(DOCUMENT_KIND, "").replace(/\s+/g, " ").trim();
    const kind = (title: string) => {
        const match = title.match(DOCUMENT_KIND)?.[0];
        return match === "Credit Note" ? 1 : 0;
    };
    return (
        standard(left.translatableTitle).localeCompare(standard(right.translatableTitle)) ||
        kind(left.translatableTitle) - kind(right.translatableTitle) ||
        left.translatableTitle.localeCompare(right.translatableTitle)
    );
}

function DocumentTypeFields({
    idPrefix,
    value,
    onChange,
    presets,
}: {
    idPrefix: string;
    value: DocumentTypeFormData;
    onChange: (value: DocumentTypeFormData) => void;
    presets: readonly ReceivingCapability[];
}) {
    const { t } = useTranslation();
    const selectedPreset = presets.find((preset) => preset.docTypeId === value.docTypeId && preset.processId === value.processId);
    return (
        <>
            <FormField label={t`Preset`} htmlFor={`${idPrefix}-preset`} optional>
                <Select
                    value={selectedPreset?.translatableTitle ?? null}
                    onValueChange={(title) => {
                        const preset = presets.find((candidate) => candidate.translatableTitle === title);
                        if (preset) onChange({ docTypeId: preset.docTypeId, processId: preset.processId });
                    }}
                >
                    <SelectTrigger id={`${idPrefix}-preset`} className="w-full">
                        <SelectValue placeholder={t`Select a preset...`} />
                    </SelectTrigger>
                    <SelectContent>
                        {presets.map((preset) => (
                            <SelectItem key={`${preset.docTypeId}:${preset.processId}`} value={preset.translatableTitle}>
                                {t(preset.translatableTitle)}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </FormField>
            <FormField label={t`Document type ID`} htmlFor={`${idPrefix}-doc-type-id`}>
                <Textarea
                    id={`${idPrefix}-doc-type-id`}
                    value={value.docTypeId}
                    onChange={(event) => onChange({ ...value, docTypeId: event.target.value })}
                    className="min-h-15 font-mono text-xs break-all"
                    spellCheck={false}
                    required
                />
            </FormField>
            <FormField label={t`Process ID`} htmlFor={`${idPrefix}-process-id`}>
                <Textarea
                    id={`${idPrefix}-process-id`}
                    value={value.processId}
                    onChange={(event) => onChange({ ...value, processId: event.target.value })}
                    className="min-h-15 font-mono text-xs break-all"
                    spellCheck={false}
                    required
                />
            </FormField>
        </>
    );
}

export function CompanyDocumentTypesManager({ teamId, companyId, onChange }: CompanyDocumentTypesManagerProps) {
    const { t } = useTranslation();
    const { format } = useDateFormat();
    const hasPermission = usePermissionChecker();
    const canWrite = hasPermission("exchange.document_types.write");
    const canDelete = hasPermission("exchange.document_types.delete");
    const [documentTypes, setDocumentTypes] = useState<CompanyDocumentType[]>([]);
    const [receivingCapabilities, setReceivingCapabilities] = useState<readonly ReceivingCapability[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isAdding, setIsAdding] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [formData, setFormData] = useState<DocumentTypeFormData>(emptyForm);
    const [editFormData, setEditFormData] = useState<DocumentTypeFormData>(emptyForm);

    useEffect(() => {
        fetchDocumentTypes();
    }, [teamId, companyId]);

    useEffect(() => {
        fetchReceivingCapabilities();
    }, []);

    const fetchDocumentTypes = async () => {
        try {
            const response = await client[":teamId"]["companies"][":companyId"]["documentTypes"].$get({
                param: { teamId, companyId },
            });
            const json = await response.json();

            if (!json.success) {
                toast.error(stringifyActionFailure(json.errors));
                return;
            }

            setDocumentTypes((json.documentTypes || []).map(dt => ({
                ...dt,
                createdAt: new Date(dt.createdAt),
                updatedAt: new Date(dt.updatedAt),
            })));
        } catch (error) {
            console.error("Error fetching document types:", error);
            toast.error(t`Failed to load company document types`);
        } finally {
            setIsLoading(false);
        }
    };

    const fetchReceivingCapabilities = async () => {
        try {
            const response = await receivingCapabilitiesClient["receivingCapabilities"].$get();
            const json = await response.json();

            if (!json.success) {
                toast.error(stringifyActionFailure(json.errors));
                return;
            }

            setReceivingCapabilities([...(json.receivingCapabilities || [])].sort(comparePresets));
        } catch (error) {
            console.error("Error fetching receiving capabilities:", error);
            toast.error(t`Failed to load supported document types`);
        }
    };

    const handleAdd = async () => {
        if (!formData.docTypeId.trim()) {
            toast.error(t`Document type ID is required`);
            return;
        }
        if (!formData.processId.trim()) {
            toast.error(t`Process ID is required`);
            return;
        }

        try {
            setIsSubmitting(true);
            const response = await client[":teamId"]["companies"][":companyId"]["documentTypes"].$post({
                param: { teamId, companyId },
                json: formData,
            });

            const json = await response.json();
            if (!json.success) {
                throw new Error(stringifyActionFailure(json.errors));
            }

            toast.success(t`Document type added successfully`);
            setFormData(emptyForm);
            setIsAdding(false);
            onChange?.();
        } catch (error) {
            toast.error(t`Failed to add document type: ${errorMessage(error)}`);
        } finally {
            setIsSubmitting(false);
            fetchDocumentTypes();
        }
    };

    const handleEdit = async () => {
        if (!editingId) {
            toast.error(t`No document type selected for editing`);
            return;
        }
        if (!editFormData.docTypeId.trim()) {
            toast.error(t`Document type ID is required`);
            return;
        }
        if (!editFormData.processId.trim()) {
            toast.error(t`Process ID is required`);
            return;
        }

        try {
            setIsSubmitting(true);
            const response = await client[":teamId"]["companies"][":companyId"]["documentTypes"][":documentTypeId"].$put({
                param: { teamId, companyId, documentTypeId: editingId },
                json: editFormData,
            });

            const json = await response.json();
            if (!json.success) {
                throw new Error(stringifyActionFailure(json.errors));
            }

            toast.success(t`Document type updated successfully`);
            setEditingId(null);
            setEditFormData(emptyForm);
            onChange?.();
        } catch (error) {
            toast.error(t`Failed to update document type: ${errorMessage(error)}`);
        } finally {
            setIsSubmitting(false);
            fetchDocumentTypes();
        }
    };

    const handleDelete = async (documentTypeId: string) => {
        const response = await client[":teamId"]["companies"][":companyId"]["documentTypes"][":documentTypeId"].$delete({
            param: { teamId, companyId, documentTypeId },
        });
        const json = await response.json();
        if (!json.success) {
            throw new Error(stringifyActionFailure(json.errors));
        }
        toast.success(t`Document type deleted successfully`);
        await fetchDocumentTypes();
        onChange?.();
    };

    const startEdit = (documentType: CompanyDocumentType) => {
        setIsAdding(false);
        setEditingId(documentType.id);
        setEditFormData({
            docTypeId: documentType.docTypeId,
            processId: documentType.processId,
        });
    };

    const cancelEdit = () => {
        setEditingId(null);
        setEditFormData(emptyForm);
    };

    const startAdd = () => {
        setEditingId(null);
        setFormData(emptyForm);
        setIsAdding(true);
    };

    const cancelAdd = () => {
        setIsAdding(false);
        setFormData(emptyForm);
    };

    // The presets not yet added to the company, apart from the one being edited.
    const presetsFor = (editing: CompanyDocumentType | null) =>
        receivingCapabilities.filter(
            (preset) =>
                (editing !== null && sameDocumentType(preset, editing)) ||
                !documentTypes.some((documentType) => sameDocumentType(preset, documentType))
        );

    return (
        <Section
            title={t`Document types`}
            description={t`Document types define what types of documents your company can receive over the Peppol network. This does not limit the types of documents you can send.`}
            action={
                canWrite && !isAdding && (
                    <Button variant="outline" size="sm" onClick={startAdd} disabled={isLoading}>
                        {t`Add document type`}
                    </Button>
                )
            }
        >
            {isAdding && (
                <div className="rounded-md border p-4">
                    <InlineForm onSubmit={handleAdd} onCancel={cancelAdd} isPending={isSubmitting}>
                        <DocumentTypeFields idPrefix="add-document-type" value={formData} onChange={setFormData} presets={presetsFor(null)} />
                    </InlineForm>
                </div>
            )}

            {isLoading ? (
                <p className="text-sm text-muted-foreground">{t`Loading...`}</p>
            ) : documentTypes.length === 0 ? (
                !isAdding && <p className="text-sm text-muted-foreground">{t`No document types yet.`}</p>
            ) : (
                <InlineList>
                    {documentTypes.map((documentType) => {
                        if (editingId === documentType.id) {
                            return (
                                <InlineListItem key={documentType.id}>
                                    <InlineForm onSubmit={handleEdit} onCancel={cancelEdit} isPending={isSubmitting}>
                                        <DocumentTypeFields
                                            idPrefix={`edit-document-type-${documentType.id}`}
                                            value={editFormData}
                                            onChange={setEditFormData}
                                            presets={presetsFor(documentType)}
                                        />
                                    </InlineForm>
                                </InlineListItem>
                            );
                        }
                        const matchingPreset = receivingCapabilities.find(preset => preset.docTypeId === documentType.docTypeId && preset.processId === documentType.processId);
                        const title = matchingPreset ? t(matchingPreset.translatableTitle) : documentType.docTypeId;
                        return (
                            <InlineListItem key={documentType.id}>
                                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                                    {matchingPreset ? (
                                        <span className="truncate text-sm" title={documentType.docTypeId}>{title}</span>
                                    ) : (
                                        <span className="font-mono text-xs break-all">{documentType.docTypeId}</span>
                                    )}
                                    <span className="text-xs text-muted-foreground">
                                        {t`updated ${format(documentType.updatedAt, "date")}`}
                                    </span>
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                    {canWrite && (
                                        <Button
                                            variant="ghost"
                                            size="icon-sm"
                                            onClick={() => startEdit(documentType)}
                                            aria-label={t`Edit ${title}`}
                                            title={t`Edit`}
                                        >
                                            <Pencil />
                                        </Button>
                                    )}
                                    {canDelete && (
                                        <ConfirmDialog
                                            title={t`Delete document type`}
                                            description={t`${title} is removed from this company. Others can no longer send this document type to it on Peppol.`}
                                            confirmButtonText={t`Delete document type`}
                                            onConfirm={() => handleDelete(documentType.id)}
                                            trigger={
                                                <Button
                                                    variant="ghost-destructive"
                                                    size="icon-sm"
                                                    aria-label={t`Delete ${title}`}
                                                    title={t`Delete`}
                                                >
                                                    <Trash2 />
                                                </Button>
                                            }
                                        />
                                    )}
                                </div>
                            </InlineListItem>
                        );
                    })}
                </InlineList>
            )}
        </Section>
    );
}
