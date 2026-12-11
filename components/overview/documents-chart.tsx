import { type ChartConfig, ChartContainer, ChartTooltip } from "@core/components/ui/chart";
import { Skeleton } from "@core/components/ui/skeleton";
import { useTranslation } from "@core/hooks/use-translation";
import { toIntlLocale } from "@core/lib/intl-locale";
import { formatNumber } from "@core/lib/number-format";
import { cn } from "@core/lib/utils";
import type { DocumentStatsDay } from "@peppol/data/document-stats";
import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

type ChartDay = {
  date: string;
  received: number;
  /** Sent that day, apart from the ones whose delivery failed, which stack on top. */
  sentOther: number;
  failed: number;
  sent: number;
};

/** The day a YYYY-MM-DD date names, read as a UTC calendar date so no time zone moves it. */
function calendarDay(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

/**
 * The documents sent and received per day, stacked: received at the bottom,
 * then the sent documents, with the sends whose every delivery failed on top.
 */
export function DocumentsChart({
  days,
  isLoading,
  isStale,
  hasFailed,
}: {
  days: DocumentStatsDay[];
  /** No days yet: a skeleton in the chart's place. */
  isLoading?: boolean;
  /** New days are on their way: the current ones stay, dimmed. */
  isStale?: boolean;
  /** The days could not be loaded. */
  hasFailed?: boolean;
}) {
  const { t, language } = useTranslation();

  const config = {
    sentOther: { label: t`Sent`, color: "var(--chart-1)" },
    received: { label: t`Received`, color: "var(--chart-3)" },
    failed: { label: t`Failed delivery`, color: "var(--chart-5)" },
  } satisfies ChartConfig;

  const data: ChartDay[] = useMemo(
    () =>
      days.map((day) => ({
        date: day.date,
        received: day.received,
        sentOther: day.sent - day.failed,
        failed: day.failed,
        sent: day.sent,
      })),
    [days]
  );

  const shortDate = useMemo(
    () => new Intl.DateTimeFormat(toIntlLocale(language), { day: "numeric", month: "short", timeZone: "UTC" }),
    [language]
  );
  const longDate = useMemo(
    () =>
      new Intl.DateTimeFormat(toIntlLocale(language), { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" }),
    [language]
  );
  // About five date labels, starting at the first day, keep the axis readable for every period.
  const ticks = data.filter((_, index) => index % Math.max(1, Math.ceil(data.length / 5)) === 0).map((day) => day.date);

  return (
    <section className="flex min-w-0 flex-col gap-4 rounded-lg border px-6 py-5" aria-busy={isLoading || isStale}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <h2 className="text-base font-semibold">{t`Documents per day`}</h2>
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <LegendItem color="var(--chart-1)">{t`Sent`}</LegendItem>
          <LegendItem color="var(--chart-3)">{t`Received`}</LegendItem>
          <LegendItem color="var(--chart-5)" line>
            {t`Failed delivery`}
          </LegendItem>
        </ul>
      </div>
      {isLoading ? (
        <Skeleton className="h-60 w-full" />
      ) : hasFailed ? (
        <p className="flex h-60 items-center justify-center text-sm text-muted-foreground">
          {t`Failed to load document statistics`}
        </p>
      ) : (
        <ChartContainer
          config={config}
          className={cn("aspect-auto h-60 w-full transition-opacity", isStale && "opacity-50")}
        >
          {/* The left margin leaves room for the first date label, centred under the first bar.
              The bars stop widening at maxBarSize, so a short period does not draw wide blocks. */}
          <BarChart data={data} barCategoryGap="18%" maxBarSize={24} margin={{ left: 16 }} accessibilityLayer>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="date"
              ticks={ticks}
              interval={0}
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              tickFormatter={(value: string) => shortDate.format(calendarDay(value)).toUpperCase()}
              className="text-micro"
            />
            <YAxis
              orientation="right"
              allowDecimals={false}
              tickLine={false}
              axisLine={false}
              width={36}
              tickFormatter={(value: number) => formatNumber(value, language)}
            />
            <ChartTooltip
              cursor={{ fill: "var(--accent)" }}
              content={({ active, payload }) => {
                const day = payload?.[0]?.payload as ChartDay | undefined;
                if (!active || !day) return null;
                return (
                  <div className="grid min-w-40 gap-1.5 rounded-lg border bg-background px-3 py-2 text-xs shadow-xl">
                    <span className="font-medium">{longDate.format(calendarDay(day.date))}</span>
                    <TooltipRow color="var(--chart-1)" label={t`Sent`} value={formatNumber(day.sent, language)} />
                    <TooltipRow color="var(--chart-3)" label={t`Received`} value={formatNumber(day.received, language)} />
                    {day.failed > 0 && (
                      <TooltipRow color="var(--chart-5)" label={t`Failed delivery`} value={formatNumber(day.failed, language)} />
                    )}
                  </div>
                );
              }}
            />
            <Bar dataKey="received" stackId="documents" fill="var(--color-received)" />
            <Bar dataKey="sentOther" stackId="documents" fill="var(--color-sentOther)" />
            <Bar dataKey="failed" stackId="documents" fill="var(--color-failed)" />
          </BarChart>
        </ChartContainer>
      )}
    </section>
  );
}

function LegendItem({ color, line, children }: { color: string; line?: boolean; children: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <span aria-hidden="true" className={line ? "h-0.5 w-2.5" : "size-2.5"} style={{ backgroundColor: color }} />
      {children}
    </li>
  );
}

function TooltipRow({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2">
      <span aria-hidden="true" className="size-2.5 shrink-0" style={{ backgroundColor: color }} />
      <span className="text-muted-foreground">{label}</span>
      <span className="ml-auto font-mono tabular-nums">{value}</span>
    </div>
  );
}
