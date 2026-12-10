import { useSyncExternalStore } from "react";

/**
 * Whether the overview currently shows the onboarding checklist. The top bar
 * reads it to leave out its "Send document" action there: the checklist leads
 * a new team step by step, and a team without a verified company cannot send yet.
 */
let isChecklistShown = false;
const listeners = new Set<() => void>();

export function setChecklistShown(shown: boolean) {
  if (isChecklistShown === shown) return;
  isChecklistShown = shown;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useIsChecklistShown(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => isChecklistShown,
    () => false
  );
}
