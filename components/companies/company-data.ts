import type { TransmittedDocuments } from "@peppol/api/documents";
import type { CompanyIdentifiers } from "@peppol/api/companies/identifiers";
import type { CompanyDocumentTypes } from "@peppol/api/companies/document-types";
import type { CompanyNotificationEmailAddresses } from "@peppol/api/companies/notification-email-addresses";
import type { ReceivingCapabilities } from "@peppol/api/receiving-capabilities";
import type { Integrations } from "@peppol/api/integrations";
import type { Webhooks } from "@peppol/api/webhooks";
import type { Company } from "@peppol/types/company";
import type { Integration } from "@peppol/types/integration";
import type { ReceivingCapability } from "@peppol/utils/type-repository/receiving-capabilities/types";
import { rc } from "@recommand/lib/client";
import { useCallback, useEffect, useState } from "react";

const documentsClient = rc<TransmittedDocuments>("peppol");
const identifiersClient = rc<CompanyIdentifiers>("peppol");
const documentTypesClient = rc<CompanyDocumentTypes>("peppol");
const notificationsClient = rc<CompanyNotificationEmailAddresses>("peppol");
const receivingCapabilitiesClient = rc<ReceivingCapabilities>("peppol");
const integrationsClient = rc<Integrations>("peppol");
const webhooksClient = rc<Webhooks>("peppol");

export type CompanyIdentifierSummary = { id: string; scheme: string; identifier: string };
export type CompanyDocumentTypeSummary = { id: string; docTypeId: string; processId: string };
export type CompanyNotificationSummary = {
  id: string;
  email: string;
  notifyIncoming: boolean;
  notifyOutgoing: boolean;
  unreachableSince: string | null;
};
export type DocumentCounts = { sent: number; received: number; failed: number };

type DocumentCountQuery = {
  direction?: "incoming" | "outgoing";
  deliveryFailed?: "true";
  from?: string;
};

/** The start of the day 29 days ago: with today, the last 30 days. */
export function last30DaysStart() {
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  from.setDate(from.getDate() - 29);
  return from;
}

export function startOfMonth() {
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  from.setDate(1);
  return from;
}

/** Counts a company's documents through the list endpoint, asking for one item and reading the total. */
export async function countCompanyDocuments(teamId: string, companyId: string, query: DocumentCountQuery) {
  const response = await documentsClient[":teamId"]["documents"].$get({
    param: { teamId },
    query: { companyId, page: 1, limit: 1, excludeAttachments: true, ...query } as never,
  });
  const json = await response.json();
  if (!json.success) throw new Error("Could not count documents");
  return json.pagination.total as number;
}

export async function getCompanyDocumentCounts(teamId: string, companyId: string, from: Date): Promise<DocumentCounts> {
  const fromIso = from.toISOString();
  const [sent, received, failed] = await Promise.all([
    countCompanyDocuments(teamId, companyId, { direction: "outgoing", from: fromIso }),
    countCompanyDocuments(teamId, companyId, { direction: "incoming", from: fromIso }),
    countCompanyDocuments(teamId, companyId, { direction: "outgoing", deliveryFailed: "true", from: fromIso }),
  ]);
  return { sent, received, failed };
}

export async function getCompanyIdentifiers(teamId: string, companyId: string): Promise<CompanyIdentifierSummary[]> {
  const response = await identifiersClient[":teamId"]["companies"][":companyId"]["identifiers"].$get({
    param: { teamId, companyId },
  });
  const json = await response.json();
  if (!json.success) throw new Error("Could not load identifiers");
  return json.identifiers.map((identifier: CompanyIdentifierSummary) => ({
    id: identifier.id,
    scheme: identifier.scheme,
    identifier: identifier.identifier,
  }));
}

export async function getCompanyDocumentTypes(teamId: string, companyId: string): Promise<CompanyDocumentTypeSummary[]> {
  const response = await documentTypesClient[":teamId"]["companies"][":companyId"]["documentTypes"].$get({
    param: { teamId, companyId },
  });
  const json = await response.json();
  if (!json.success) throw new Error("Could not load document types");
  return (json.documentTypes || []).map((documentType: CompanyDocumentTypeSummary) => ({
    id: documentType.id,
    docTypeId: documentType.docTypeId,
    processId: documentType.processId,
  }));
}

export async function getCompanyNotifications(teamId: string, companyId: string): Promise<CompanyNotificationSummary[]> {
  const response = await notificationsClient[":teamId"]["companies"][":companyId"]["notification-email-addresses"].$get({
    param: { teamId, companyId },
  });
  const json = await response.json();
  if (!json.success) throw new Error("Could not load notifications");
  return (json.notificationEmailAddresses || []).map((address) => ({
    id: address.id,
    email: address.email,
    notifyIncoming: address.notifyIncoming,
    notifyOutgoing: address.notifyOutgoing,
    unreachableSince: address.unreachableSince ? String(address.unreachableSince) : null,
  }));
}

export async function getCompanyIntegrations(teamId: string, companyId: string): Promise<Integration[]> {
  const response = await integrationsClient[":teamId"]["integrations"].$get({
    param: { teamId },
    query: { companyId },
  });
  const json = await response.json();
  if (!json.success) throw new Error("Could not load integrations");
  return (json.integrations || []) as Integration[];
}

/** The webhooks that fire for the company: its own and those for every company of the team. */
export async function getCompanyWebhookCount(teamId: string, companyId: string): Promise<number> {
  const response = await webhooksClient[":teamId"]["webhooks"].$get({
    param: { teamId },
    query: { companyId },
  });
  const json = await response.json();
  if (!json.success) throw new Error("Could not load webhooks");
  return json.webhooks.length;
}

let receivingCapabilitiesCache: Promise<readonly ReceivingCapability[]> | null = null;

/** The document types Recommand knows by name, to show a company's document types by title. */
export function useReceivingCapabilities() {
  const [capabilities, setCapabilities] = useState<readonly ReceivingCapability[]>([]);
  useEffect(() => {
    if (!receivingCapabilitiesCache) {
      receivingCapabilitiesCache = (async () => {
        const response = await receivingCapabilitiesClient["receivingCapabilities"].$get();
        const json = await response.json();
        return json.success ? json.receivingCapabilities : [];
      })().catch(() => {
        receivingCapabilitiesCache = null;
        return [];
      });
    }
    let cancelled = false;
    receivingCapabilitiesCache.then((result) => {
      if (!cancelled) setCapabilities(result);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return capabilities;
}

/** How a company identifier relates to the company: its enterprise number, its VAT number or another one. */
export function identifierKind(company: Pick<Company, "enterpriseNumber" | "vatNumber">, identifier: CompanyIdentifierSummary) {
  const normalize = (value: string | null | undefined) => (value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const value = normalize(identifier.identifier);
  if (value && value === normalize(company.vatNumber)) return "vat" as const;
  if (value && value === normalize(company.enterpriseNumber)) return "enterprise" as const;
  return "other" as const;
}

/**
 * Loads something for a set of keys and keeps what was loaded, so a list can
 * ask for the rows it shows and keep the ones it already has.
 */
export function useKeyedLoader<T>(load: (key: string) => Promise<T>, keys: string[], resetKey: string) {
  const [values, setValues] = useState<Record<string, T>>({});
  const [requested] = useState(() => new Set<string>());

  useEffect(() => {
    requested.clear();
    setValues({});
  }, [resetKey]);

  const keysKey = keys.join(",");
  useEffect(() => {
    for (const key of keys) {
      if (requested.has(key)) continue;
      requested.add(key);
      load(key)
        .then((value) => setValues((prev) => ({ ...prev, [key]: value })))
        .catch(() => requested.delete(key));
    }
  }, [keysKey, resetKey]);

  const forget = useCallback((key: string) => {
    requested.delete(key);
    setValues((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  return { values, forget };
}
