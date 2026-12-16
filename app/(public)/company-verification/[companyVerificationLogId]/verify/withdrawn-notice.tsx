import { Link } from "react-router-dom";
import { ButtonLink } from "@core/components/ui/button";
import { useUser } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import { VerificationStatusCard, VerificationStatusPage } from "@peppol/components/company-verification/layout";

/**
 * Shown for a verification link that support withdrew because an earlier session of
 * the same company already held the identity check. It is not a refusal. The earlier
 * session is not linked from here: its link was given to whoever started it, and
 * team members follow the company's verification from their companies overview.
 */
export function WithdrawnNotice({ companyName }: { companyName: string }) {
    const { t } = useTranslation();
    const user = useUser();
    return (
        <VerificationStatusPage eyebrow={companyName}>
            <VerificationStatusCard
                state="info"
                title={t`Verification link withdrawn`}
                description={t`This link was withdrawn because an earlier verification of ${companyName} had already been submitted. It is not a rejection, and you do not need to submit anything here.`}
            >
                {user && (
                    <div className="flex">
                        <ButtonLink variant="outline" size="sm" render={<Link to="/companies" />}>
                            {t`Go to companies`}
                        </ButtonLink>
                    </div>
                )}
            </VerificationStatusCard>
        </VerificationStatusPage>
    );
}
