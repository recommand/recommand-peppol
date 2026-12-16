import { useState } from "react";
import { AlertCircle } from "lucide-react";
import { StatusMessage } from "@recommand/components/status-feedback";
import { Button } from "@core/components/ui/button";
import type { CompanyFormData } from "@peppol/types/company";
import { CompanyDetailsFields, hasRequiredCompanyDetails, type CompanyDetailsFieldsValue } from "@peppol/components/company-form-fields";
import { useTranslation } from "@core/hooks/use-translation";

type Step2Props = {
    data: Partial<CompanyFormData>;
    onNext: (data: Partial<CompanyFormData>) => void;
    onBack: (data: Partial<CompanyFormData>) => void;
    /** Follows what is typed, before it is confirmed with Next. */
    onDraftChange?: (data: Partial<CompanyFormData>) => void;
    /** Why creating the company failed, when the flow came back here to correct it. */
    createError?: string | null;
};

export function Step2Info({ data, onNext, onBack, onDraftChange, createError }: Step2Props) {
    const { t } = useTranslation();
    const [detailsData, setDetailsData] = useState<Partial<CompanyDetailsFieldsValue>>({
        name: data.name ?? "",
        address: data.address ?? "",
        postalCode: data.postalCode ?? "",
        city: data.city ?? "",
        email: data.email ?? null,
        phone: data.phone ?? null,
    });

    const handleNext = () => {
        onNext(detailsData);
    };

    const isValid = hasRequiredCompanyDetails(detailsData);

    return (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (isValid) handleNext(); }}>
            <CompanyDetailsFields
                value={detailsData}
                onChange={(partial) => {
                    const next = { ...detailsData, ...partial };
                    setDetailsData(next);
                    onDraftChange?.(next);
                }}
            />
            {createError && (
                <StatusMessage tone="error" icon={AlertCircle} title={t`Failed to create company`} description={createError} />
            )}
            <div className="flex justify-between gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => onBack(detailsData)}>
                    {t`Back`}
                </Button>
                <Button type="submit" disabled={!isValid}>
                    {t`Next`}
                </Button>
            </div>
        </form>
    );
}
