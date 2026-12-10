import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";

/**
 * Marks a part of the overview that shows sample values because the API does
 * not provide them yet, so that nobody takes them for the team's own figures.
 * Remove it together with the sample values once the data is available.
 */
export function SampleDataBadge({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <span
      title={t`Not available yet: these are sample values.`}
      className={cn(
        "inline-flex shrink-0 items-center rounded-sm border border-dashed px-1.5 text-micro text-muted-foreground",
        className
      )}
    >
      {t`Sample data`}
    </span>
  );
}
