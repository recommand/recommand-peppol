import { AsyncLocalStorage } from "node:async_hooks";
import { listEventTypeDefinitions } from "@core/data/rules/events";
import { addBackendEventListener } from "@core/lib/backend-events";
import type { EventEnvelope } from "@core/lib/rules/types";

// Every rule event is also emitted as a backend event before the rules see it. A
// simulation runs inside `captureEvents`, and the listener below adds each event
// emitted in that run to the run's own list, so concurrent runs never see each
// other's events and code outside a simulation is not affected.
const capturing = new AsyncLocalStorage<EventEnvelope[]>();
const listenedTypes = new Set<string>();

/** Listens to every event type registered so far; event types are registered at startup. */
function listenToEventTypes() {
  for (const definition of listEventTypeDefinitions()) {
    if (listenedTypes.has(definition.type)) continue;
    listenedTypes.add(definition.type);
    addBackendEventListener<EventEnvelope>(definition.type, (_type, event) => {
      capturing.getStore()?.push(event);
    });
  }
}

/** Runs `run`, and returns with its result the rule events it published, in order. */
export async function captureEvents<T>(run: () => Promise<T>): Promise<{ result: T; events: EventEnvelope[] }> {
  listenToEventTypes();
  const events: EventEnvelope[] = [];
  const result = await capturing.run(events, run);
  return { result, events };
}
