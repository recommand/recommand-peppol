import { useEffect, useRef, useState } from "react";
import { Loader2, AlertCircle } from "lucide-react";
import { Button } from "@core/components/ui/button";
import { StatusMessage } from "@recommand/components/status-feedback";
import { rc } from "@recommand/lib/client";
import type { Companies } from "@peppol/api/companies";
import type { Company, CompanyFormData } from "@peppol/types/company";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useTranslation } from "@core/hooks/use-translation";

const client = rc<Companies>("peppol");

type Step4Props = {
    teamId: string;
    data: CompanyFormData;
    onNext: (company: Company, verificationUrl: string, verificationLogId: string) => void;
    /** Tells the flow whether the request to create the company is under way. */
    onCreatingChange?: (isCreating: boolean) => void;
    onBack: () => void;
    /** Goes back to correct what the server refused: the details step when it named one of its fields, otherwise the first step. */
    onEdit: (target: "identity" | "details", message: string) => void;
    onSetUpLater?: () => void;
};

type CreateError = {
    message: string;
    // The server refused the details themselves, so sending them again fails again.
    needsEdit: boolean;
    target: "identity" | "details";
};

const DETAIL_FIELDS = ["name", "address", "postalCode", "city", "email", "phone"];

export function Step4Create({ teamId, data, onNext, onCreatingChange, onBack, onEdit, onSetUpLater }: Step4Props) {
    const { t } = useTranslation();
    const [error, setError] = useState<CreateError | null>(null);
    const [isCreating, setIsCreating] = useState(false);
    const hasStarted = useRef(false);

    useEffect(() => {
        if (hasStarted.current) return;
        hasStarted.current = true;
        createCompany();
    }, []);

    const createCompany = async () => {
        setIsCreating(true);
        onCreatingChange?.(true);
        setError(null);
        try {
            const response = await client[":teamId"]["companies"].$post({
                param: { teamId },
                json: data,
            });
            const json = await response.json();
            if (!json.success) {
                const fields = Object.keys(json.errors);
                setError({
                    message: stringifyActionFailure(json.errors).trim(),
                    // A 4xx answer is about the request, such as a VAT number in the wrong
                    // format; only a server or network failure is worth trying again.
                    needsEdit: response.status < 500 || fields.some((key) => key !== "root"),
                    target: fields.some((key) => DETAIL_FIELDS.includes(key)) ? "details" : "identity",
                });
                return;
            }
            onNext(json.company as Company, json.verificationUrl, json.verificationLogId);
        } catch (err) {
            setError({ message: err instanceof Error ? err.message : t`An unexpected error occurred`, needsEdit: false, target: "identity" });
        } finally {
            setIsCreating(false);
            onCreatingChange?.(false);
        }
    };

    if (isCreating) {
        return (
            <div className="flex flex-col items-center justify-center py-12 gap-4">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <p className="text-sm text-muted-foreground">{t`Creating your company...`}</p>
            </div>
        );
    }

    if (error) {
        return (
            <div className="space-y-4">
                <StatusMessage
                    tone="error"
                    icon={AlertCircle}
                    title={t`Failed to create company`}
                    description={error.message}
                />
                {error.needsEdit ? (
                    <div className="flex justify-between gap-2">
                        {onSetUpLater && (
                            <Button type="button" variant="outline" onClick={onSetUpLater}>
                                {t`Set up later`}
                            </Button>
                        )}
                        <Button type="button" className="ml-auto" onClick={() => onEdit(error.target, error.message)}>
                            {t`Edit details`}
                        </Button>
                    </div>
                ) : (
                    <div className="flex justify-between gap-2">
                        <Button type="button" variant="outline" onClick={onBack}>
                            {t`Back`}
                        </Button>
                        <Button type="button" onClick={createCompany}>
                            {t`Try again`}
                        </Button>
                    </div>
                )}
            </div>
        );
    }

    return null;
}
