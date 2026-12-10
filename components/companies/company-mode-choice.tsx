import { RadioGroup, RadioGroupItem } from '@core/components/ui/radio-group';
import { useTranslation } from '@core/hooks/use-translation';
import { cn } from '@core/lib/utils';
import { useId } from 'react';

/**
 * Whether a company only sends documents, or also receives them, which
 * registers it as a recipient in the SMP (the Peppol address book). The same
 * choice when creating a company and when editing it.
 */
export function CompanyModeChoice({
  isSmpRecipient,
  onChange,
  disabled,
  'aria-labelledby': labelledBy,
}: {
  isSmpRecipient: boolean;
  onChange: (isSmpRecipient: boolean) => void;
  disabled?: boolean;
  'aria-labelledby'?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const options = [
    {
      value: 'both',
      label: t`Send and receive documents`,
      description: t`The company is registered as a recipient in the SMP (the Peppol address book), so suppliers can send documents to it.`,
    },
    {
      value: 'send',
      label: t`Send documents only`,
      description: t`The company sends documents through Recommand and is not registered as a recipient.`,
    },
  ];
  const value = isSmpRecipient ? 'both' : 'send';

  return (
    <RadioGroup
      value={value}
      onValueChange={(next) => onChange(next === 'both')}
      disabled={disabled}
      aria-labelledby={labelledBy}
      className="gap-2"
    >
      {options.map((option) => (
        <label
          key={option.value}
          htmlFor={`${id}-${option.value}`}
          className={cn(
            'flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 transition-colors',
            value === option.value ? 'border-primary bg-active' : 'hover:bg-accent',
          )}
        >
          <RadioGroupItem id={`${id}-${option.value}`} value={option.value} className="mt-0.5" />
          <span className="flex flex-col gap-0.5">
            <span className="text-sm font-medium">{option.label}</span>
            <span className="text-xs text-balance text-muted-foreground">{option.description}</span>
          </span>
        </label>
      ))}
    </RadioGroup>
  );
}
