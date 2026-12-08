import { afterAll, beforeEach, describe, expect, it, setSystemTime, spyOn } from "bun:test";

// The provider's list of document types is read once and shared, but not for ever: a
// failed read is not kept, and an old list is read again, so neither a passing outage
// nor a type the provider added later refuses registrations until a restart.

let reads = 0;
let failNext = false;
const atClient = await import("../data/at/client");
const readSpy = spyOn(atClient, "fetchArratechJson").mockImplementation((async () => {
  reads++;
  if (failNext) {
    failNext = false;
    throw new Error("provider unavailable");
  }
  return { items: [{ id: `read-${reads}` }] };
}) as never);
const { getArratechDocumentTypes } = await import("../data/at/document-types");

let now = Date.parse("2026-12-08T12:00:00Z");
const advance = (ms: number) => {
  now += ms;
  setSystemTime(new Date(now));
};

beforeEach(() => {
  // Each test starts past the lifetime of whatever the previous one left cached.
  advance(2 * 60 * 60 * 1000);
  reads = 0;
  failNext = false;
});

afterAll(() => {
  readSpy.mockRestore();
  setSystemTime();
});

describe("the provider's document types", () => {
  it("are read once for concurrent and later callers", async () => {
    const [first, second] = await Promise.all([getArratechDocumentTypes(false), getArratechDocumentTypes(false)]);
    advance(30 * 60 * 1000);
    const later = await getArratechDocumentTypes(false);

    expect(reads).toBe(1);
    expect(first).toEqual(second);
    expect(later).toEqual(first);
  });

  it("are read again once the list is an hour old", async () => {
    await getArratechDocumentTypes(false);
    advance(60 * 60 * 1000);

    expect(await getArratechDocumentTypes(false)).toEqual([{ id: "read-2" }]);
  });

  it("are read again sooner when a caller asks for a recent list", async () => {
    await getArratechDocumentTypes(false);
    advance(2 * 60 * 1000);

    expect(await getArratechDocumentTypes(false, { maxAgeMs: 60_000 })).toEqual([{ id: "read-2" }]);
  });

  it("are not kept when the read fails", async () => {
    failNext = true;
    await expect(getArratechDocumentTypes(false)).rejects.toThrow("provider unavailable");

    expect(await getArratechDocumentTypes(false)).toEqual([{ id: "read-2" }]);
  });

  it("are kept per network", async () => {
    await getArratechDocumentTypes(false);
    await getArratechDocumentTypes(true);

    expect(reads).toBe(2);
  });
});
