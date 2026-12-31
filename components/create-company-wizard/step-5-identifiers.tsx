import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@core/components/ui/button";
import { StatusMessage } from "@recommand/components/status-feedback";
import { CompanyIdentifiersManager } from "@peppol/components/company-identifiers-manager";
import type { Company } from "@peppol/types/company";
import { useTranslation } from "@core/hooks/use-translation";
import { useHasPermission } from "@core/hooks/user";
import { isVerificationEnforced } from "@peppol/utils/playground";

type Step5Props = {
    teamId: string;
    company: Company;
    verificationRequirements: "strict" | "trusted" | "lax" | null;
    useTestNetwork: boolean;
    onNext: () => void;
};

export function Step5Identifiers({ teamId, company, verificationRequirements, useTestNetwork, onNext }: Step5Props) {
    const { t } = useTranslation();
    const canReadIdentifiers = useHasPermission("exchange.identifiers.read");
    // Unknown until the list has loaded, so the warning does not flash.
    const [identifierCount, setIdentifierCount] = useState<number | null>(null);

    return (
        <div className="space-y-4">
            <div className="space-y-2">
                <p className="text-sm text-muted-foreground">
                    {t`The company is created. You can change its details later on the company page.`}
                </p>
                <p className="text-sm text-muted-foreground">
                    {t`Peppol identifiers are the addresses your company uses on the Peppol network. By default, identifiers were created from your enterprise or VAT number. You can add additional identifiers here if needed.`}
                </p>
                {company.country === "DE" && !company.vatNumber && (
                    <p className="text-sm text-muted-foreground">
                        {t`German companies are addressed on Peppol by their VAT number, under scheme 9930 and as GEBA under scheme 0246. Without a VAT number, add your GLN (scheme 0088) or IBAN (scheme 9918) here. Public authorities add their Leitweg-ID under scheme 0204.`}
                    </p>
                )}
            </div>
            {canReadIdentifiers && (
                <CompanyIdentifiersManager
                    teamId={teamId}
                    companyId={company.id}
                    isSmpRecipient={company.isSmpRecipient}
                    publishedOnSmp={company.isSmpRecipient && (!isVerificationEnforced({ verificationRequirements, country: company.country, useTestNetwork }) || company.isVerified)}
                    embedded
                    onLoad={(identifiers) => setIdentifierCount(identifiers.length)}
                />
            )}
            {identifierCount === 0 && (
                <StatusMessage
                    tone="warning"
                    icon={AlertTriangle}
                    title={t`No Peppol identifier yet`}
                    description={t`The company needs a Peppol identifier to send or receive documents. Add one here or later on the company page.`}
                />
            )}
            <div className="flex justify-end pt-2">
                <Button type="button" onClick={onNext}>
                    {t`Continue`}
                </Button>
            </div>
        </div>
    );
}
