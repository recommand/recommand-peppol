import type { TranslationFunction } from "@core/lib/translations";
import { type DeliveryDisplay, getDeliveryDisplay } from "@peppol/components/rules/rules-data";
import type { DeliveryLogEntryDto } from "./types";

/** How an entry's outcome shows, as on the rule page. */
export function getDeliveryLogDisplay(entry: DeliveryLogEntryDto, t: TranslationFunction): DeliveryDisplay {
  return getDeliveryDisplay(
    { status: entry.status, lastResponseStatus: entry.httpStatus, actionType: entry.type },
    t
  );
}

export function getDeliveryTypeLabel(entry: Pick<DeliveryLogEntryDto, "type">, t: TranslationFunction) {
  return entry.type === "email" ? t`Email` : t`Webhook`;
}

/** A document as a list names it: its number and the other party, or its ID. */
export function getDocumentLabel(entry: Pick<DeliveryLogEntryDto, "document" | "documentId">, t: TranslationFunction) {
  if (entry.document) {
    const name = entry.document.number ?? t`Document`;
    return entry.document.counterparty ? `${name} · ${entry.document.counterparty}` : name;
  }
  return entry.documentId ?? "";
}
