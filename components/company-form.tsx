import { fieldLabelClassName } from "@core/components/form-section";
import type { Company } from "@peppol/types/company";
import { CompanyDetailsFields, CompanyIdentityFields } from "@peppol/components/company-form-fields";
import { CompanyModeChoice } from "@peppol/components/companies/company-mode-choice";
import { StatusMessage } from "@recommand/components/status-feedback";
import { AlertTriangle } from "lucide-react";
import { useTranslation } from "@core/hooks/use-translation";

type CompanyFormProps = {
    company: Partial<Company>;
    onChange: (company: Partial<Company>) => void;
    showEnterpriseNumberForBelgianCompanies?: boolean;
    showVerificationWarning?: boolean;
    showCountryChangeWarning?: boolean;
};

/** The fields of a company, for a form that brings its own buttons, such as the edit dialog. */
export function CompanyForm({ company, onChange, showEnterpriseNumberForBelgianCompanies = false, showVerificationWarning = false, showCountryChangeWarning = false }: CompanyFormProps) {
    const { t } = useTranslation();
    const mergeCompany = (updates: Partial<Company>) => {
        onChange({ ...company, ...updates });
    };

    return (
        <div className="flex flex-col gap-4">
            <CompanyDetailsFields value={company} onChange={(updates) => mergeCompany(updates)} />
            <CompanyIdentityFields
                value={company}
                onChange={(updates) => mergeCompany(updates)}
                showEnterpriseNumberForBelgianCompanies={showEnterpriseNumberForBelgianCompanies}
                showDutchEnterpriseNumberSchemeAlert={true}
            />
            <div className="flex flex-col gap-1.5">
                <span id="company-mode-label" className={fieldLabelClassName}>
                    {t`Sending and receiving`}
                </span>
                <CompanyModeChoice
                    isSmpRecipient={company.isSmpRecipient === true}
                    onChange={(isSmpRecipient) => mergeCompany({ isSmpRecipient })}
                    aria-labelledby="company-mode-label"
                />
            </div>
            {showCountryChangeWarning && (
                <StatusMessage
                    tone="warning"
                    icon={AlertTriangle}
                    title={t`Changing the country`}
                    description={t`The country can only be changed before verification starts and before the company is registered on the Peppol network. Saving replaces the default Peppol identifiers with those of the new country, and any identifier you added yourself has to be valid there. Enter the VAT number of the new country as well. Afterwards, create a new company instead, or contact support@recommand.eu.`}
                />
            )}
            {showVerificationWarning && (
                <StatusMessage
                    tone="warning"
                    icon={AlertTriangle}
                    title={t`Saving will require re-verification`}
                    description={t`The VAT or enterprise number changed. Saving will revoke open verification sessions and any current verification status, and the company will need to be verified again.`}
                />
            )}
        </div>
    );
}
