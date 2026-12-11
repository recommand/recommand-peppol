import { useEffect, useState } from "react";
import { AlertCircle } from "lucide-react";
import { Button } from "@core/components/ui/button";
import { AsyncButton } from "@core/components/async-button";
import { StatusMessage } from "@recommand/components/status-feedback";
import { rc } from "@recommand/lib/client";
import type { Companies } from "@peppol/api/companies";
import type { CompanyFormData } from "@peppol/types/company";
import {
    CompanyIdentityFields,
    getCompanyCountryDefaults,
    validateCompanyIdentity,
    type CompanyIdentityErrors,
    type CompanyIdentityFieldsValue,
} from "@peppol/components/company-form-fields";
import { getCountrySupportLevel } from "@peppol/utils/countries";
import { cleanVatNumber } from "@peppol/utils/util";
import { useTranslation } from "@core/hooks/use-translation";

const client = rc<Companies>("peppol");

/** The company details a VAT lookup filled in. */
export type VatLookupDetails = Pick<CompanyFormData, "name" | "address" | "postalCode" | "city">;

type Step1Props = {
    teamId: string;
    data: Partial<CompanyFormData>;
    /**
     * The VAT number the company details were last looked up for. The lookup runs
     * again only when the VAT number changed, so details edited in the next step are
     * kept when this step is opened again for another change.
     */
    lookedUpVatNumber: string | null;
    /** Moves on with the identity, and the details a VAT lookup found for a new VAT number. */
    onNext: (data: Partial<CompanyFormData>, lookup: { vatNumber: string; details: VatLookupDetails } | null) => void;
    /** Follows what is typed, before it is confirmed with Next. */
    onDraftChange?: (data: Partial<CompanyFormData>) => void;
    onCancel?: () => void;
    offerSetUpLater: boolean;
    /** Why creating the company failed, when the flow came back here to correct it. */
    createError?: string | null;
};

export function Step1Vat({ teamId, data, lookedUpVatNumber, onNext, onDraftChange, onCancel, offerSetUpLater, createError }: Step1Props) {
    const { t } = useTranslation();
    const [identityData, setIdentityData] = useState<Partial<CompanyIdentityFieldsValue>>({
        ...(data.country ? getCompanyCountryDefaults(data.country) : {}),
        country: data.country,
        vatNumber: data.vatNumber ?? null,
        enterpriseNumber: data.enterpriseNumber ?? null,
        enterpriseNumberScheme: data.enterpriseNumberScheme ?? null,
    });
    // Coming back after a failed create shows what is wrong with the numbers straight away.
    const [errors, setErrors] = useState<CompanyIdentityErrors>(() => (createError ? validateCompanyIdentity(identityData) : {}));

    useEffect(() => {
        const field = errors.vatNumber ? "company-vat-number" : errors.enterpriseNumber ? "company-enterprise-number" : null;
        if (createError && field) document.getElementById(field)?.focus();
    }, []);

    const mergeIdentityData = (partial: Partial<CompanyIdentityFieldsValue>) => {
        const next = { ...identityData, ...partial };
        setIdentityData(next);
        onDraftChange?.(next);
        // A field that was flagged is checked again as it is corrected; others wait for blur.
        setErrors((previous) => {
            const checked = validateCompanyIdentity(next);
            return {
                vatNumber: previous.vatNumber && !("country" in partial) ? checked.vatNumber : undefined,
                enterpriseNumber: previous.enterpriseNumber && !("country" in partial) ? checked.enterpriseNumber : undefined,
            };
        });
    };

    const checkField = (field: keyof CompanyIdentityErrors) => {
        setErrors((previous) => ({ ...previous, [field]: validateCompanyIdentity(identityData)[field] }));
    };

    // Companies can only be created in a supported country, so there is no going on
    // without one: not by the button, nor by submitting the form another way.
    const canContinue = Boolean(identityData.country) && getCountrySupportLevel(identityData.country) !== "unsupported";
    // A create error that the number checks do not explain, such as a refused country, is shown as is.
    const otherCreateError = createError && !errors.vatNumber && !errors.enterpriseNumber ? createError : null;

    const handleNext = async () => {
        const country = identityData.country;
        if (!country || !canContinue) return;
        const found = validateCompanyIdentity(identityData);
        setErrors(found);
        if (found.vatNumber || found.enterpriseNumber) {
            document.getElementById(found.vatNumber ? "company-vat-number" : "company-enterprise-number")?.focus();
            return;
        }
        const vatNumber = identityData.vatNumber?.trim() ?? "";
        const enterpriseNumber = identityData.enterpriseNumber?.trim() ?? "";
        const enterpriseNumberScheme = identityData.enterpriseNumberScheme ?? "";
        const identity = {
            country,
            vatNumber: vatNumber || null,
            enterpriseNumber: enterpriseNumber || null,
            // Belgian numbers are published under 0208, also when the enterprise number is taken from the VAT number.
            enterpriseNumberScheme: enterpriseNumberScheme || (country === "BE" && (vatNumber || enterpriseNumber) ? "0208" : null),
        };

        const vatChanged = cleanVatNumber(vatNumber) !== cleanVatNumber(lookedUpVatNumber);
        if (country === "BE" && vatNumber.length >= 4 && vatChanged) {
            try {
                const response = await client[":teamId"]["vat-lookup"].$get({
                    param: { teamId },
                    query: { country, vatNumber },
                });
                const json = await response.json();
                if (json.success) {
                    onNext(identity, {
                        vatNumber,
                        details: {
                            name: json.name ?? "",
                            address: json.address ?? "",
                            postalCode: json.postalCode ?? "",
                            city: json.city ?? "",
                        },
                    });
                    return;
                }
            } catch {
            }
        }
        onNext(identity, null);
    };

    return (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); handleNext(); }}>
            <CompanyIdentityFields
                value={identityData}
                onChange={mergeIdentityData}
                showEnterpriseNumberForBelgianCompanies
                errors={errors}
                onFieldBlur={checkField}
            />
            {otherCreateError && (
                <StatusMessage tone="error" icon={AlertCircle} title={t`Failed to create company`} description={otherCreateError} />
            )}
            <div className="flex justify-between gap-2 pt-2">
                {onCancel && !offerSetUpLater && (
                    <Button type="button" variant="outline" onClick={onCancel}>
                        {t`Cancel`}
                    </Button>
                )}
                <AsyncButton type="submit" className="ml-auto" onClick={handleNext} disabled={!canContinue}>
                    {t`Next`}
                </AsyncButton>
            </div>
        </form>
    );
}
