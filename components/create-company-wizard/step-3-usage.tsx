import { useState } from "react";
import { Button } from "@core/components/ui/button";
import { useTranslation } from "@core/hooks/use-translation";
import { CompanyModeChoice } from "@peppol/components/companies/company-mode-choice";

type Step3Props = {
    isSmpRecipient: boolean;
    onNext: (isSmpRecipient: boolean) => void;
    onBack: () => void;
};

export function Step3Usage({ isSmpRecipient, onNext, onBack }: Step3Props) {
    const { t } = useTranslation();
    const [selected, setSelected] = useState(isSmpRecipient);

    return (
        <div className="space-y-4">
            <p id="company-usage-question" className="text-sm text-muted-foreground">
                {t`What do you want to use Recommand for with this company?`}
            </p>
            <CompanyModeChoice isSmpRecipient={selected} onChange={setSelected} aria-labelledby="company-usage-question" />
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
