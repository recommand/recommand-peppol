import { Button } from '@core/components/ui/button';
import { Spinner } from '@core/components/ui/spinner';
import { useTranslation } from '@core/hooks/use-translation';
import { cn } from '@core/lib/utils';
import type { FormEvent, ReactNode } from 'react';

/** The rows of a list that is edited in place, such as a company's Peppol identifiers. */
export function InlineList({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cn('flex flex-col rounded-md border', className)}>{children}</ul>;
}

export function InlineListItem({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <li
      className={cn(
        'flex items-center justify-between gap-4 border-b px-4 py-3 last:border-b-0',
        className,
      )}
    >
      {children}
    </li>
  );
}

/**
 * The form of a row that is added or edited in place: its fields, then Cancel
 * and Save at the bottom right. Enter in a field saves.
 */
export function InlineForm({
  onSubmit,
  onCancel,
  isPending,
  submitLabel,
  canSubmit = true,
  children,
  className,
}: {
  onSubmit: () => void;
  onCancel: () => void;
  isPending: boolean;
  submitLabel?: string;
  canSubmit?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const { t } = useTranslation();
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending || !canSubmit) return;
    onSubmit();
  };
  return (
    <form onSubmit={handleSubmit} className={cn('flex w-full min-w-0 flex-col gap-4', className)}>
      {children}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel} disabled={isPending}>
          {t`Cancel`}
        </Button>
        <Button type="submit" size="sm" disabled={isPending || !canSubmit}>
          {isPending && <Spinner aria-hidden />}
          {submitLabel ?? t`Save`}
        </Button>
      </div>
    </form>
  );
}
