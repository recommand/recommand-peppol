import { describe, expect, it, mock } from "bun:test";

// The event types' email helpers import the database module; none is used here.
mock.module("@recommand/db", () => ({ db: {} }));
const { listEventTypeDefinitions } = await import("@core/data/rules/events");
const { registerPeppolEventTypes } = await import("@peppol/lib/event-types");

// "Send test event" sends each event type's sample through a rule. A sample that
// no longer fits its payload would make every test of that rule fail, so each is
// checked against the schema real events are checked against.
describe("event type samples", () => {
  registerPeppolEventTypes();
  const definitions = listEventTypeDefinitions().filter((definition) => definition.type.startsWith("peppol."));

  it("gives every Peppol event type a sample", () => {
    expect(definitions.length).toBeGreaterThan(0);
    expect(definitions.filter((definition) => !definition.sample).map((definition) => definition.type)).toEqual([]);
  });

  for (const definition of definitions) {
    it(`${definition.type} has a sample that fits its payload and projects to a webhook body`, () => {
      const sample = definition.sample!("team_sample");
      expect(() => definition.payload.parse(sample.payload)).not.toThrow();
      if (definition.webhook) {
        const body = definition.webhook.project({
          id: "ev_sample",
          type: definition.type,
          teamId: "team_sample",
          aggregateType: definition.aggregateType,
          aggregateId: sample.aggregateId,
          correlationId: null,
          idempotencyKey: "idem_sample",
          payload: definition.payload.parse(sample.payload),
          createdAt: new Date().toISOString(),
          test: true,
        });
        expect(body.eventType).toBe(definition.webhook.eventType);
      }
    });
  }
});
