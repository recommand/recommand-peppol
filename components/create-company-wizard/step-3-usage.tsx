import { useState } from "react";
import { Info } from "lucide-react";
import { Button } from "@core/components/ui/button";
import { StatusMessage } from "@recommand/components/status-feedback";
import { useTranslation } from "@core/hooks/use-translation";
import { CompanyModeChoice } from "@peppol/components/companies/company-mode-choice";

type Step3Props = {
    isSmpRecipient: boolean;
    /**
     * Whether the numbers entered in the first step give the company a Peppol
     * identifier by default. Without one the company can neither send nor
     * receive until an identifier is added in the identifiers step.
     */
    hasDefaultIdentifier: boolean;
    onNext: (isSmpRecipient: boolean) => void;
    onBack: () => void;
    /** Follows the choice, before it is confirmed. */
    onDraftChange?: (isSmpRecipient: boolean) => void;
};

export function Step3Usage({ isSmpRecipient, hasDefaultIdentifier, onNext, onBack, onDraftChange }: Step3Props) {
    const { t } = useTranslation();
    const [selected, setSelected] = useState(isSmpRecipient);

    return (
        <div className="space-y-4">
            <p id="company-usage-question" className="text-sm text-muted-foreground">
                {t`What do you want to use Recommand for with this company?`}
            </p>
            <CompanyModeChoice
                isSmpRecipient={selected}
                onChange={(next) => {
                    setSelected(next);
                    onDraftChange?.(next);
                }}
                aria-labelledby="company-usage-question"
            />
            {!hasDefaultIdentifier && (
                <StatusMessage
                    tone="info"
                    icon={Info}
                    title={t`No Peppol identifier yet`}
                    description={t`Sending and receiving both need a Peppol identifier. None can be made from the numbers you entered: go back to add a VAT or enterprise number or add an identifier in the next step.`}
                />
            )}
            <div className="flex justify-between gap-2 pt-2">
                <Button type="button" variant="outline" onClick={onBack}>
                    {t`Back`}
                </Button>
                <Button type="button" onClick={() => onNext(selected)}>
                    {t`Create company`}
                </Button>
            </div>
        </div>
    );
}
