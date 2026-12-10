import { useState, useEffect } from "react";
import { Button } from "@core/components/ui/button";
import { FormDialog } from "@core/components/form-dialog";
import { FormField, FormLabel, fieldLabelClassName } from "@core/components/form-section";
import { cn } from "@core/lib/utils";
import { Input } from "@core/components/ui/input";
import { Label } from "@core/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@core/components/ui/radio-group";
import { Checkbox } from "@core/components/ui/checkbox";
import { rc } from "@recommand/lib/client";
import type { TransmittedDocuments } from "@peppol/api/documents";
import { toast } from "@core/components/ui/sonner";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useActiveTeam } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import { isExportRangeWithinLimit } from "@peppol/utils/export-range";

const client = rc<TransmittedDocuments>("peppol");

interface ExportDocumentsDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

export function ExportDocumentsDialog({
    open,
    onOpenChange,
}: ExportDocumentsDialogProps) {
    const { t } = useTranslation();
    const activeTeam = useActiveTeam();
    const [startDateTime, setStartDateTime] = useState("");
    const [endDateTime, setEndDateTime] = useState("");
    const [outputType, setOutputType] = useState<"flat" | "nested">("flat");
    const [includeIncoming, setIncludeIncoming] = useState(true);
    const [includeOutgoing, setIncludeOutgoing] = useState(true);
    const [errors, setErrors] = useState<{
        startDateTime?: string;
        endDateTime?: string;
    }>({});

    const formatDateTimeLocal = (date: Date): string => {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const day = String(date.getDate()).padStart(2, "0");
        const hours = String(date.getHours()).padStart(2, "0");
        const minutes = String(date.getMinutes()).padStart(2, "0");
        return `${year}-${month}-${day}T${hours}:${minutes}`;
    };

    const getDefaultDateRange = () => {
        const now = new Date();
        const startOfCurrentMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
        const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0);

        return {
            start: formatDateTimeLocal(startOfLastMonth),
            end: formatDateTimeLocal(startOfCurrentMonth),
        };
    };

    useEffect(() => {
        if (open) {
            const defaults = getDefaultDateRange();
            setStartDateTime(defaults.start);
            setEndDateTime(defaults.end);
            setIncludeIncoming(true);
            setIncludeOutgoing(true);
            setErrors({});
        }
    }, [open]);

    const hasDirection = includeIncoming || includeOutgoing;

    const validateInputs = (): boolean => {
        const newErrors: typeof errors = {};

        if (startDateTime && endDateTime) {
            const start = new Date(startDateTime);
            const end = new Date(endDateTime);

            if (end <= start) {
                newErrors.endDateTime = t`End datetime must be after start datetime`;
            } else if (!isExportRangeWithinLimit(start, end)) {
                newErrors.endDateTime = t`Date range must not exceed 1 month (31 days)`;
            }
        }

        setErrors(newErrors);
        return Object.keys(newErrors).length === 0;
    };

    // Throws when the export fails, so the dialog shows why; stays open on an invalid range.
    const handleExport = async () => {
        if (!validateInputs() || !activeTeam?.id) {
            return false;
        }

        const start = new Date(startDateTime);
        const end = new Date(endDateTime);

        let direction: "incoming" | "outgoing" | undefined;
        if (includeIncoming && !includeOutgoing) {
            direction = "incoming";
        } else if (includeOutgoing && !includeIncoming) {
            direction = "outgoing";
        }

        const response = await client[":teamId"]["documents"]["export"]
            .$post({
                param: { teamId: activeTeam.id },
                json: {
                    from: start,
                    to: end,
                    outputType,
                    generatePdf: "never",
                    ...(direction && { direction }),
                },
            })
            .catch((error) => {
                console.error("Failed to export documents:", error);
                throw new Error(t`Failed to export documents. Please try again.`);
            });

        if (!response.ok) {
            const json = (await response.json().catch(() => ({}))) as { errors?: { [key: string]: string[] | undefined } };
            throw new Error(json.errors ? stringifyActionFailure(json.errors) : t`Failed to export documents. Please try again.`);
        }

        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = response.headers.get("Content-Disposition")?.split("filename=")[1]?.replaceAll('"', "") || "documents.zip";

        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);

        toast.success(t`Documents exported successfully`);
    };

    const setRange = (start: Date, end: Date) => {
        setStartDateTime(formatDateTimeLocal(start));
        setEndDateTime(formatDateTimeLocal(end));
        setErrors({});
    };

    return (
        <FormDialog
            open={open}
            onOpenChange={onOpenChange}
            onClosed={() => setOutputType("flat")}
            title={t`Export documents`}
            description={t`Export all sent/received documents within a date range (max 1 month) as a ZIP archive.`}
            submitLabel={t`Export`}
            canSubmit={Boolean(activeTeam?.id && startDateTime && endDateTime && hasDirection)}
            onSubmit={handleExport}
        >
            <div className="flex items-center gap-1">
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                        const now = new Date();
                        setRange(
                            new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0),
                            new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0)
                        );
                    }}
                >
                    {t`Last month`}
                </Button>
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                        const now = new Date();
                        setRange(
                            new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0),
                            new Date(now.getFullYear(), now.getMonth() + 1, 1, 0, 0, 0)
                        );
                    }}
                >
                    {t`This month`}
                </Button>
            </div>
            <FormField label={t`From (inclusive)`} htmlFor="export-start" error={errors.startDateTime}>
                <Input
                    id="export-start"
                    type="datetime-local"
                    required
                    value={startDateTime}
                    onChange={(e) => {
                        setStartDateTime(e.target.value);
                        setErrors({});
                    }}
                    aria-invalid={!!errors.startDateTime || undefined}
                    aria-describedby={errors.startDateTime ? "export-start-error" : undefined}
                />
            </FormField>
            <FormField label={t`Until (exclusive)`} htmlFor="export-end" error={errors.endDateTime}>
                <Input
                    id="export-end"
                    type="datetime-local"
                    required
                    value={endDateTime}
                    onChange={(e) => {
                        setEndDateTime(e.target.value);
                        setErrors({});
                    }}
                    aria-invalid={!!errors.endDateTime || undefined}
                    aria-describedby={errors.endDateTime ? "export-end-error" : undefined}
                />
            </FormField>
            <fieldset className="flex min-w-0 flex-col gap-2">
                <legend className={cn("mb-2", fieldLabelClassName)}>{t`Document direction`}</legend>
                <div className="flex items-center gap-2">
                    <Checkbox
                        id="includeIncoming"
                        checked={includeIncoming}
                        onCheckedChange={(checked) => setIncludeIncoming(checked === true)}
                    />
                    <Label htmlFor="includeIncoming" className="cursor-pointer font-normal">
                        {t`Include incoming documents`}
                    </Label>
                </div>
                <div className="flex items-center gap-2">
                    <Checkbox
                        id="includeOutgoing"
                        checked={includeOutgoing}
                        onCheckedChange={(checked) => setIncludeOutgoing(checked === true)}
                    />
                    <Label htmlFor="includeOutgoing" className="cursor-pointer font-normal">
                        {t`Include outgoing documents`}
                    </Label>
                </div>
                {!hasDirection && (
                    <p role="alert" className="text-xs text-destructive">
                        {t`At least one direction must be selected`}
                    </p>
                )}
            </fieldset>
            <div className="flex flex-col gap-2">
                <FormLabel>
                    <span id="export-output-type">{t`Output type`}</span>
                </FormLabel>
                <RadioGroup aria-labelledby="export-output-type" value={outputType} onValueChange={(value) => setOutputType(value as "flat" | "nested")}>
                    <div className="flex items-center gap-2">
                        <RadioGroupItem value="flat" id="flat" />
                        <Label htmlFor="flat" className="cursor-pointer font-normal">
                            {t`Flat UBLs (all XMLs in root)`}
                        </Label>
                    </div>
                    <div className="flex items-center gap-2">
                        <RadioGroupItem value="nested" id="nested" />
                        <Label htmlFor="nested" className="cursor-pointer font-normal">
                            {t`Nested structure (document packages)`}
                        </Label>
                    </div>
                </RadioGroup>
            </div>
        </FormDialog>
    );
}
