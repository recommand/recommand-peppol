import { describe, expect, it, mock } from "bun:test";

// The provider answers a Peppol Directory publication request with 200 and reports
// each participant's outcome in the body. A refusal there is an error, except for a
// participant the Directory already lists or one that is not active yet.

mock.module("@recommand/db", () => ({ db: {} }));
const { assertPublished } = await import("../data/at/smp");

describe("a Peppol Directory publication result", () => {
  it("is accepted when the participant succeeded or the body has no outcomes", () => {
    expect(() => assertPublished({ succeeded: ["p1"], failed: [] }, "p1")).not.toThrow();
    expect(() => assertPublished(null, "p1")).not.toThrow();
  });

  it("is accepted when the participant is already listed", () => {
    const result = { failed: [{ id: "p1", error: { code: 1149, message: "Participant already registered" } }] };
    expect(() => assertPublished(result, "p1")).not.toThrow();
  });

  it("is accepted when the participant is not active yet, since its activation publishes it", () => {
    const result = { failed: [{ id: "p1", error: { code: 2402, message: "Participant has pending gating conditions" } }] };
    expect(() => assertPublished(result, "p1")).not.toThrow();
  });

  it("is refused when the participant failed for another reason", () => {
    const result = {
      succeeded: ["p2"],
      failed: [{ id: "p1", error: { code: 1148, message: "Participant not found" } }],
    };
    expect(() => assertPublished(result, "p1")).toThrow("(1148): Participant not found");
  });

  it("ignores another participant's failure", () => {
    const result = { failed: [{ id: "p2", error: { code: 1148, message: "Participant not found" } }] };
    expect(() => assertPublished(result, "p1")).not.toThrow();
  });
});
