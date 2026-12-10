import { fieldLabelClassName } from "@core/components/form-section";
import { Skeleton } from "@core/components/ui/skeleton";
import { cn } from "@core/lib/utils";
import type { ReactNode } from "react";

/** One key figure of the overview: a label, the figure and a line of context below it. */
export function KpiCard({
  label,
  value,
  detail,
  badge,
  isLoading,
  children,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  /** Next to the label, such as a mark that the figure is sample data. */
  badge?: ReactNode;
  isLoading?: boolean;
  /** Below the detail, such as a meter. */
  children?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border px-5 py-4">
      <div className="flex items-center justify-between gap-2">
        <span className={cn(fieldLabelClassName, "truncate font-semibold")}>{label}</span>
        {badge}
      </div>
      {isLoading ? (
        <>
          <Skeleton className="h-9 w-24" />
          <Skeleton className="h-4 w-32" />
        </>
      ) : (
        <>
          <span className="text-kpi tracking-tight tabular-nums">{value}</span>
          {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
        </>
      )}
      {children}
    </div>
  );
}

/** A thin bar that fills up to `value` out of `max`. */
export function KpiMeter({ value, max, label }: { value: number; max: number; label: string }) {
  const percent = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      className="mt-1 h-1.5 bg-accent"
    >
      <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
    </div>
  );
}
