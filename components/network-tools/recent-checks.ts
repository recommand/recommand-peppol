import type { AddressStatus, DocumentTypeChoice } from "./check-recipient";

/** A check as Recent checks lists it: what was typed, for which document type, and its outcome. */
export type RecentCheck = {
  recipient: string;
  documentType: DocumentTypeChoice | null;
  status: AddressStatus;
  checkedAt: string;
};

const LIMIT = 8;

function storageKey(teamId: string) {
  return `peppol.network-tools.recent-checks.${teamId}`;
}

/** The team's recent checks in this browser, newest first. */
export function readRecentChecks(teamId: string): RecentCheck[] {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey(teamId)) ?? "[]");
    return Array.isArray(stored) ? stored.filter(isRecentCheck) : [];
  } catch {
    return [];
  }
}

/** Puts a check in front of the list, replacing an earlier check of the same recipient and type. */
export function addRecentCheck(teamId: string, check: RecentCheck): RecentCheck[] {
  const checks = [
    check,
    ...readRecentChecks(teamId).filter((existing) => !sameCheck(existing, check)),
  ].slice(0, LIMIT);
  try {
    localStorage.setItem(storageKey(teamId), JSON.stringify(checks));
  } catch {
    // A full or blocked storage only costs the list.
  }
  return checks;
}

function sameCheck(left: RecentCheck, right: RecentCheck) {
  return (
    left.recipient === right.recipient &&
    left.documentType?.docTypeId === right.documentType?.docTypeId &&
    left.documentType?.processId === right.documentType?.processId
  );
}

function isRecentCheck(value: unknown): value is RecentCheck {
  if (!value || typeof value !== "object") return false;
  const check = value as Partial<RecentCheck>;
  return typeof check.recipient === "string" && typeof check.status === "string";
}
