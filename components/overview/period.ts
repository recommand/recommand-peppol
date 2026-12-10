/** The periods the overview offers, in days. */
export const OVERVIEW_PERIODS = [7, 30, 90] as const;
export type OverviewPeriod = (typeof OVERVIEW_PERIODS)[number];
export const DEFAULT_OVERVIEW_PERIOD: OverviewPeriod = 30;

export function isOverviewPeriod(value: unknown): value is OverviewPeriod {
  return OVERVIEW_PERIODS.includes(Number(value) as OverviewPeriod);
}

/**
 * The last `days` whole calendar days in the browser's time zone, today
 * included: from the start of the first day to the start of tomorrow.
 */
export function overviewPeriodRange(days: OverviewPeriod, now = new Date()): { from: Date; to: Date } {
  const to = new Date(now);
  to.setHours(0, 0, 0, 0);
  to.setDate(to.getDate() + 1);
  const from = new Date(to);
  from.setDate(from.getDate() - days);
  return { from, to };
}

/** The browser's IANA time zone, which the stats split into calendar days. */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** The change from `previous` to `current` in whole percent, or null when there is nothing to compare with. */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}
