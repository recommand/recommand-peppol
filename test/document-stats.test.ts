import { describe, expect, it, mock } from "bun:test";
import type { DocumentStatsRow } from "../data/document-stats";

// What needs a database is covered by test/db/document-stats.db.test.ts.
mock.module("@recommand/db", () => ({ db: {} }));
const { calendarDays, previousPeriodOf, summarizeDocumentStats } = await import("../data/document-stats");
const { getOverviewStatsQuerySchema } = await import("../api/overview/shared");

describe("calendar days of a period", () => {
  it("lists every day the period touches, in the requested time zone", () => {
    expect(
      calendarDays(new Date("2026-10-01T00:00:00Z"), new Date("2026-10-04T00:00:00Z"), "UTC")
    ).toEqual(["2026-10-01", "2026-10-02", "2026-10-03"]);
    // 22:30 UTC on 30 September is already 1 October in Brussels.
    expect(
      calendarDays(
        new Date("2026-09-30T22:30:00Z"),
        new Date("2026-10-02T21:59:00Z"),
        "Europe/Brussels"
      )
    ).toEqual(["2026-10-01", "2026-10-02"]);
  });

  it("neither skips nor repeats a day across a daylight saving change", () => {
    const days = calendarDays(
      new Date("2026-10-23T22:00:00Z"),
      new Date("2026-10-27T23:00:00Z"),
      "Europe/Brussels"
    );
    expect(days).toEqual(["2026-10-24", "2026-10-25", "2026-10-26", "2026-10-27"]);
  });

  it("is empty for an empty period", () => {
    const instant = new Date("2026-10-01T00:00:00Z");
    expect(calendarDays(instant, instant, "UTC")).toEqual([]);
  });
});

describe("document stats", () => {
  const period = {
    from: new Date("2026-10-01T00:00:00Z"),
    to: new Date("2026-10-03T00:00:00Z"),
    timeZone: "UTC",
  };
  const row = (overrides: Partial<DocumentStatsRow>): DocumentStatsRow => ({
    inPeriod: true,
    date: "2026-10-01",
    direction: "outgoing",
    deliveryStatus: "delivered",
    count: 1,
    ...overrides,
  });

  it("compares the period with the one of equal length right before it", () => {
    expect(previousPeriodOf(period.from, period.to)).toEqual({
      from: new Date("2026-09-29T00:00:00Z"),
      to: period.from,
    });
  });

  it("adds the groups up per period, direction, delivery status and day", () => {
    const stats = summarizeDocumentStats(
      [
        row({ count: 5 }),
        row({ deliveryStatus: "failed", count: 2 }),
        row({ date: "2026-10-02", deliveryStatus: "pending", count: 1 }),
        row({ date: "2026-10-02", deliveryStatus: null, count: 3 }),
        row({ direction: "incoming", deliveryStatus: null, count: 4 }),
        row({ inPeriod: false, date: "2026-09-30", count: 7 }),
        row({ inPeriod: false, date: "2026-09-30", direction: "incoming", deliveryStatus: null, count: 6 }),
      ],
      period
    );

    expect(stats.sent).toBe(11);
    expect(stats.received).toBe(4);
    expect(stats.previous).toEqual({ sent: 7, received: 6 });
    expect(stats.deliveryStatus).toEqual({ delivered: 5, failed: 2, pending: 1, none: 3 });
    expect(stats.days).toEqual([
      { date: "2026-10-01", sent: 7, received: 4, failed: 2 },
      { date: "2026-10-02", sent: 4, received: 0, failed: 0 },
    ]);
  });

  it("has an entry for every day, also without documents", () => {
    const stats = summarizeDocumentStats([], period);
    expect(stats.days.map((day) => day.date)).toEqual(["2026-10-01", "2026-10-02"]);
    expect(stats.sent).toBe(0);
  });
});

describe("overview stats query", () => {
  it("defaults to the 30 days up to now, in UTC", () => {
    const before = Date.now();
    const query = getOverviewStatsQuerySchema.parse({});
    expect(query.to.getTime()).toBeGreaterThanOrEqual(before);
    expect(query.to.getTime() - query.from.getTime()).toBe(30 * 24 * 60 * 60 * 1000);
    expect(query.timeZone).toBe("UTC");
    expect(query.companyIds).toBeUndefined();
  });

  it("accepts one company or several", () => {
    expect(getOverviewStatsQuerySchema.parse({ companyId: "c_1" }).companyIds).toEqual(["c_1"]);
    expect(getOverviewStatsQuerySchema.parse({ companyId: ["c_1", "c_2"] }).companyIds).toEqual([
      "c_1",
      "c_2",
    ]);
  });

  it("refuses an unknown time zone, a reversed period and one longer than a year", () => {
    expect(getOverviewStatsQuerySchema.safeParse({ timeZone: "Mars/Olympus" }).success).toBe(false);
    expect(
      getOverviewStatsQuerySchema.safeParse({ from: "2026-10-02T00:00:00Z", to: "2026-10-01T00:00:00Z" })
        .success
    ).toBe(false);
    expect(
      getOverviewStatsQuerySchema.safeParse({ from: "2025-01-01T00:00:00Z", to: "2026-10-01T00:00:00Z" })
        .success
    ).toBe(false);
  });
});
