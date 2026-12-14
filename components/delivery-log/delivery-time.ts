import { useDateFormat } from "@core/hooks/use-date-format";
import { useTranslation } from "@core/hooks/use-translation";
import { useCallback, useMemo } from "react";

function isSameDay(a: Date, b: Date) {
  return a.toDateString() === b.toDateString();
}

/**
 * When something happened on the Delivery log: the time to the second, and the
 * day as "today", "yesterday" or the date.
 */
export function useDeliveryTime() {
  const { t, language } = useTranslation();
  const { format } = useDateFormat();
  const timeFormat = useMemo(
    () => new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }),
    [language]
  );

  const time = useCallback((value: string | Date) => timeFormat.format(new Date(value)), [timeFormat]);

  /** The day, in lower case to stand under a time: "today", "yesterday" or the date. */
  const day = useCallback(
    (value: string | Date) => {
      const date = new Date(value);
      const today = new Date();
      const yesterday = new Date(today);
      yesterday.setDate(today.getDate() - 1);
      if (isSameDay(date, today)) return t`today`;
      if (isSameDay(date, yesterday)) return t`yesterday`;
      return format(date, "compact");
    },
    [t, format]
  );

  /** The day and the time on one line: "Today, 16:51:40", "Yesterday, 09:02:11" or "Dec 12, 16:51:40". */
  const dayAndTime = useCallback(
    (value: string | Date) => {
      const date = new Date(value);
      const today = new Date();
      const yesterday = new Date(today);
      yesterday.setDate(today.getDate() - 1);
      const dayLabel = isSameDay(date, today)
        ? t`Today`
        : isSameDay(date, yesterday)
          ? t`Yesterday`
          : format(date, "compact");
      return `${dayLabel}, ${time(date)}`;
    },
    [t, format, time]
  );

  /** The full date and time, for a tooltip. */
  const full = useCallback((value: string | Date) => format(value, "dateTimeFull"), [format]);

  return { time, day, dayAndTime, full };
}
