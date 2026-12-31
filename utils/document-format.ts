import { formatDate, formatDateRange } from "@core/lib/date-format";
import { toIntlLocale } from "@core/lib/intl-locale";
import { formatNumber } from "@core/lib/number-format";
import type { DocumentLanguage } from "@peppol/utils/document-language";

const DECIMAL = /^[+-]?\d+(?:\.(\d+))?$/;
const MAX_FRACTION_DIGITS = 20;
const DATE = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/;

/**
 * A decimal in the language's notation, with exactly the decimals it was given: a price of
 * 0.12345 isn't rounded and 12.40 keeps its zero. Text that isn't a decimal is returned as it is.
 */
export function formatDecimal(
  value: string | number | null | undefined,
  language: DocumentLanguage,
  options: Intl.NumberFormatOptions = {},
): string {
  const text = String(value ?? "").trim();
  const match = DECIMAL.exec(text);
  if (!match) return text;
  const digits = Math.min(match[1]?.length ?? 0, MAX_FRACTION_DIGITS);
  // Formatted from its text, since a number can't hold every decimal a document may state
  return new Intl.NumberFormat(toIntlLocale(language), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    ...options,
  }).format(text as Intl.StringNumericLiteral);
}

/** A VAT rate with its percent sign, without trailing zeros: 21%, or 5,5 % in French. */
export function formatPercentage(
  value: string | number | null | undefined,
  language: DocumentLanguage,
): string {
  const text = String(value ?? "").trim();
  if (!DECIMAL.test(text)) return text;
  return formatNumber(text, language, {
    style: "unit",
    unit: "percent",
    maximumFractionDigits: MAX_FRACTION_DIGITS,
  });
}

/**
 * A date as a document states it, with its time when it has one. Dates in a document are calendar
 * dates and local times, so they're never moved to another time zone. Text that isn't a date is
 * returned as it is.
 */
export function formatDocumentDate(
  value: string | null | undefined,
  language: DocumentLanguage,
): string {
  const text = value?.trim() ?? "";
  const match = DATE.exec(text);
  if (!match) return text;
  const [, day, time] = match;
  const formatted = time
    ? formatDate(`${day}T${time}:00Z`, "dateTime", language, { timeZone: "UTC" })
    : formatDate(`${day}T00:00:00Z`, "date", language, { timeZone: "UTC" });
  return formatted || text;
}

/** A billing period, open on the side it has no date for, or null without any date. */
export function formatDocumentPeriod(
  period: { startDate?: string | null; endDate?: string | null } | null | undefined,
  language: DocumentLanguage,
): string | null {
  if (!period || (!period.startDate && !period.endDate)) return null;
  const { startDate, endDate } = period;
  if (startDate && endDate && DATE.test(startDate) && DATE.test(endDate)) {
    return formatDateRange(startDate.slice(0, 10), endDate.slice(0, 10), language, { timeZone: "UTC" });
  }
  return `${formatDocumentDate(startDate, language) || "…"} – ${formatDocumentDate(endDate, language) || "…"}`;
}
