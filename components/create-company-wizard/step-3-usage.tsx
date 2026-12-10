import { useState } from "react";
import { Button } from "@core/components/ui/button";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";

type UsageOption = "send" | "receive" | "both";

type Step3Props = {
    isSmpRecipient: boolean;
    onNext: (isSmpRecipient: boolean) => void;
    onBack: () => void;
};

export function Step3Usage({ isSmpRecipient, onNext, onBack }: Step3Props) {
    const { t } = useTranslation();
    const defaultOption: UsageOption = isSmpRecipient ? "both" : "send";
    const [selected, setSelected] = useState<UsageOption>(defaultOption);

    const options: { value: UsageOption; label: string; description: string }[] = [
        {
            value: "send",
            label: t`Send documents only`,
            description: t`Use Recommand to send Peppol documents to your customers.`,
        },
        {
            value: "receive",
            label: t`Receive documents only`,
            description: t`Register your company in the Peppol network so suppliers can send you documents.`,
        },
        {
            value: "both",
            label: t`Send and receive documents`,
            description: t`Full Peppol participation: send documents and receive them from your network.`,
        },
    ];

    const handleNext = () => {
        onNext(selected !== "send");
    };

    return (
        <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
                {t`What do you want to use Recommand for with this company?`}
            </p>
            <div className="space-y-2">
                {options.map(({ value, label, description }) => (
                    <button
                        key={value}
                        type="button"
                        aria-pressed={selected === value}
                        onClick={() => setSelected(value)}
                        className={cn(
                            "w-full rounded-lg border px-4 py-3 text-left transition-colors",
                            selected === value ? "border-primary bg-active" : "hover:bg-accent"
                        )}
                    >
                        <div className="flex items-start gap-3">
                            <span
                                aria-hidden
                                className={cn(
                                    "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border-[1.5px]",
                                    selected === value ? "border-primary" : "border-input"
                                )}
                            >
                                {selected === value && <span className="size-2 rounded-full bg-primary" />}
                            </span>
                            <div>
                                <div className="text-sm">{label}</div>
                                <div className="text-xs text-muted-foreground mt-0.5 text-balance">{description}</div>
                            </div>
                        </div>
                    </button>
                ))}
            </div>
            <div className="flex justify-between gap-2 pt-2">
                <Button type="button" variant="outline" onClick={onBack}>
                    {t`Back`}
                </Button>
                <Button type="button" onClick={handleNext}>
                    {t`Create Company`}
                </Button>
            </div>
        </div>
    );
}
