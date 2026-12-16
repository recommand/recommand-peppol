import { describe, expect, it } from "bun:test";
import { assertPublished } from "../data/at/directory-publication";

describe("a Peppol Directory publication result", () => {
  it("is accepted when the participant succeeded", () => {
    expect(() => assertPublished({ succeeded: ["p1"], failed: [] }, "p1")).not.toThrow();
    expect(() => assertPublished({ succeeded: ["p1"], failed: [{ id: "p2" }] }, "p1")).not.toThrow();
  });

  it("is accepted when the participant is already listed", () => {
    const result = { failed: [{ id: "p1", error: { code: 1149, message: "Participant already registered" } }] };
    expect(() => assertPublished(result, "p1")).not.toThrow();
  });

  it("reports pending publication as retryable even after activation", () => {
    const result = { failed: [{ id: "p1", error: { code: 2402, message: "Participant has pending gating conditions" } }] };
    expect(() => assertPublished(result, "p1")).toThrow("2402");
    expect(() => assertPublished({ failed: [{ id: "p1", error: { code: "2402" } }] }, "p1")).toThrow("2402");
  });

  it("is refused when the participant failed for another reason", () => {
    const result = {
      succeeded: ["p2"],
      failed: [{ id: "p1", error: { code: 1148, message: "Participant not found" } }],
    };
    expect(() => assertPublished(result, "p1")).toThrow("(1148): Participant not found");
  });

  it("does not mistake an absent or unrelated outcome for confirmation", () => {
    expect(() => assertPublished(null, "p1")).toThrow("not confirmed");
    expect(() => assertPublished({ succeeded: ["p2"], failed: [] }, "p1")).toThrow("not confirmed");
    expect(() => assertPublished({ failed: [{ id: "p2" }] }, "p1")).toThrow("not confirmed");
  });
});
