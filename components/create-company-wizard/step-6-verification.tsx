import { useState } from "react";
import { Button } from "@core/components/ui/button";
import type { Company } from "@peppol/types/company";
import { ForwardSection } from "@peppol/app/(public)/company-verification/[companyVerificationLogId]/verify/forward-section";
import { useTranslation } from "@core/hooks/use-translation";

type Step6Props = {
    teamId: string;
    company: Company;
    verificationUrl: string;
    verificationLogId: string;
    onComplete: (company: Company) => void;
};

export function Step6Verification({ company, verificationUrl, verificationLogId, onComplete }: Step6Props) {
    const { t } = useTranslation();
    const [forwarded, setForwarded] = useState(false);

    const handleVerify = () => {
        window.location.href = verificationUrl;
    };

    return (
        <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
                {t`To send or receive documents on behalf of ${company.name}, you must verify your identity to confirm you are authorized to act for this company.`}
            </p>
            <ForwardSection
                companyVerificationLogId={verificationLogId}
                layout="inline"
                onAction={() => setForwarded(true)}
            />
            {/* Like the other steps: the way out on the left, the way forward on the right. Once someone else
                has the link, finishing here is the way forward. */}
            <div className="flex justify-between gap-2 pt-2">
                {forwarded ? (
                    <>
                        <Button type="button" variant="outline" onClick={handleVerify}>
                            {t`Start verification`}
                        </Button>
                        <Button type="button" onClick={() => onComplete(company)}>
                            {t`Done`}
                        </Button>
                    </>
                ) : (
                    <>
                        <Button type="button" variant="ghost" onClick={() => onComplete(company)}>
                            {t`Skip for now`}
                        </Button>
                        <Button type="button" onClick={handleVerify}>
                            {t`Start verification`}
                        </Button>
                    </>
                )}
            </div>
        </div>
    );
}
