import { StatusPixel } from "@core/components/ui/status-pixel";
import { useTranslation } from "@core/hooks/use-translation";
import { usePermissionChecker } from "@core/hooks/user";
import { formatAmount } from "@core/lib/number-format";
import type { SearchActionGroup, SearchGroup, SearchResult, SearchUIConfig } from "@core/lib/search-ui-config";
import { shortenId } from "@core/lib/shorten-id";
import { rc } from "@recommand/lib/client";
import type { Companies } from "@peppol/api/companies";
import type { TransmittedDocuments } from "@peppol/api/documents";
import {
  CompanyPeppolStatusLabel,
  getCompanyPeppolStatus,
  useTeamVerificationSettings,
  type CompanyPeppolStatus,
} from "@peppol/components/companies/peppol-status";
import {
  getDocumentStatus,
  getDocumentStatusLabel,
  getDocumentStatusPixel,
  type DocumentStatus,
} from "@peppol/lib/client/document-status";
import { getDocumentSummary } from "@peppol/lib/client/document-summary";
import { recipientInSearch } from "@peppol/lib/client/recipient-in-search";
import type { TransmittedDocumentWithoutBody } from "@peppol/data/transmitted-documents";
import type { Company } from "@peppol/types/company";
import { Activity, BadgeCheck, Building2, FileText, Send } from "lucide-react";
import { useMemo, useRef } from "react";

const documentsClient = rc<TransmittedDocuments>("peppol");
const companiesClient = rc<Companies>("peppol");

/** Shorter searches only find a document by its exact ID or number. */
export const MIN_SEARCH_LENGTH = 3;

/** How many results each group shows when all scopes are searched, and when one is. */
const LIMITS = { all: { companies: 3, documents: 5 }, scoped: 8 } as const;

type DocumentResultData = {
  id: string;
  number: string | null;
  direction: "incoming" | "outgoing";
  counterparty: string | null;
  amount: number | null;
  currency: string;
  status: DocumentStatus;
  createdAt: string;
};

type CompanyResultData = {
  id: string;
  name: string;
  peppolId: string | null;
  status: CompanyPeppolStatus;
};

type VerificationSettings = Parameters<typeof getCompanyPeppolStatus>[1];

type ApiDocument = Omit<TransmittedDocumentWithoutBody, "createdAt" | "updatedAt" | "readAt"> & {
  createdAt: string;
};

function toDocumentResult(document: ApiDocument): SearchResult {
  const summary = getDocumentSummary(document);
  const data: DocumentResultData = {
    id: document.id,
    number: summary.number,
    direction: document.direction,
    counterparty: summary.counterpartyName ?? summary.counterpartyAddress,
    amount: summary.amount,
    currency: summary.currency,
    status: getDocumentStatus(document),
    createdAt: document.createdAt,
  };
  return { scope: "documents", key: `document:${document.id}`, href: `/documents/${document.id}`, data };
}

function toCompanyResult(company: Company, settings: VerificationSettings): SearchResult {
  const data: CompanyResultData = {
    id: company.id,
    name: company.name,
    peppolId: company.enterpriseNumber
      ? company.enterpriseNumberScheme
        ? `${company.enterpriseNumberScheme}:${company.enterpriseNumber}`
        : company.enterpriseNumber
      : company.vatNumber,
    status: getCompanyPeppolStatus(company, settings),
  };
  return { scope: "companies", key: `company:${company.id}`, href: `/companies/${company.id}`, data };
}

async function searchDocuments(
  teamId: string,
  search: string,
  options: { limit: number; exact: boolean; signal: AbortSignal }
): Promise<{ results: SearchResult[]; total: number }> {
  const response = await documentsClient[":teamId"]["documents"].$get(
    {
      param: { teamId },
      query: {
        search,
        searchMode: options.exact ? "exact" : "ranked",
        limit: options.limit,
        page: 1,
        excludeAttachments: "true",
      },
    },
    { init: { signal: options.signal } }
  );
  const json = await response.json();
  if (!json.success) throw new Error("Could not search documents");
  return {
    results: (json.documents as unknown as ApiDocument[]).map(toDocumentResult),
    total: json.pagination.total,
  };
}

async function searchCompanies(
  teamId: string,
  search: string,
  options: { limit: number; settings: VerificationSettings; signal: AbortSignal }
): Promise<SearchResult[]> {
  const response = await companiesClient[":teamId"]["companies"].$get(
    { param: { teamId }, query: { search, limit: options.limit } },
    { init: { signal: options.signal } }
  );
  const json = await response.json();
  if (!json.success || !Array.isArray(json.companies)) throw new Error("Could not search companies");
  return (json.companies as unknown as Company[]).map((company) => toCompanyResult(company, options.settings));
}

/**
 * The top bar search for this app: the team's companies and documents, each for
 * who may see them, or null for who may see neither. Pass the result to the
 * `topbar.search` UI config.
 */
export function useTopBarSearchConfig(): SearchUIConfig {
  const { t } = useTranslation();
  const hasPermission = usePermissionChecker();
  const canReadDocuments = hasPermission("exchange.documents.read");
  const canReadCompanies = hasPermission("exchange.companies.read");
  const canSend = hasPermission("exchange.documents.send");
  // The API request log asks for the same permission as the API keys themselves.
  const canReadApiRequests = hasPermission("core.api_keys.read");
  const settings = useTeamVerificationSettings();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  return useMemo<SearchUIConfig>(() => {
    // One request the server refuses would fail the whole search, so what the
    // user may not see is not asked for.
    const canSearch: Record<string, boolean> = { documents: canReadDocuments, companies: canReadCompanies };
    if (!canReadDocuments && !canReadCompanies) return null;
    return {
      placeholder: canReadDocuments ? t`Search documents and IDs` : t`Search companies and IDs`,
      hint: t`Searches IDs, numbers, names and VAT`,
      scopes: [
        { id: "documents", label: t`Documents`, icon: FileText },
        { id: "companies", label: t`Companies`, icon: Building2 },
      ].filter((scope) => canSearch[scope.id]),
      async search(query, { teamId, scope, signal }) {
        const exact = query.length < MIN_SEARCH_LENGTH;
        const wants = (id: string) => canSearch[id] && (scope === null || scope === id);
        const [companies, documents] = await Promise.all([
          wants("companies") && !exact
            ? searchCompanies(teamId, query, {
                limit: scope ? LIMITS.scoped : LIMITS.all.companies,
                settings: settingsRef.current,
                signal,
              })
            : [],
          wants("documents")
            ? searchDocuments(teamId, query, {
                limit: scope ? LIMITS.scoped : LIMITS.all.documents,
                exact,
                signal,
              })
            : { results: [], total: 0 },
        ]);
        const groups: SearchGroup[] = [
          { scope: "companies", heading: t`Companies`, results: companies },
          {
            scope: "documents",
            heading: t`Documents`,
            results: documents.results,
            more:
              !exact && documents.total > documents.results.length
                ? {
                    label: t`Show all ${documents.total} documents matching “${query}”`,
                    // With the view named, the list does not bring back the filters it had last time.
                    href: `/documents?view=all&search=${encodeURIComponent(query)}`,
                  }
                : undefined,
          },
        ];
        return groups;
      },
      async refreshRecent(results, { teamId, signal }) {
        const refreshed = await Promise.all(
          results.map(async (result) => {
            const id = (result.data as { id?: unknown } | null)?.id;
            if (typeof id !== "string" || !canSearch[result.scope]) return null;
            try {
              const found =
                result.scope === "documents"
                  ? (await searchDocuments(teamId, id, { limit: 1, exact: true, signal })).results
                  : result.scope === "companies"
                    ? await searchCompanies(teamId, id, { limit: 1, settings: settingsRef.current, signal })
                    : [];
              return found.find((entry) => entry.key === result.key) ?? null;
            } catch (error) {
              // Only an answer that the result is gone drops it.
              if (signal.aborted) throw error;
              return result;
            }
          })
        );
        return refreshed.filter((result): result is SearchResult => result !== null);
      },
      actions(query, groups) {
        const first = (scope: string) => groups.find((group) => group.scope === scope)?.results[0]?.data;
        const company = first("companies") as CompanyResultData | undefined;
        const document = first("documents") as DocumentResultData | undefined;
        const recipient = recipientInSearch(query);
        const actionGroups: SearchActionGroup[] = [
          {
            id: "actions",
            heading: t`Actions`,
            actions: [
              ...(company && canSend
                ? [
                    {
                      key: `send:${company.id}`,
                      label: t`Send a document as ${company.name}`,
                      icon: Send,
                      href: `/send-document?company=${encodeURIComponent(company.id)}`,
                    },
                  ]
                : []),
              ...(document && canReadApiRequests
                ? [
                    {
                      key: `api-requests:${document.id}`,
                      label: t`Show API requests for ${document.number ?? shortenId(document.id)}`,
                      icon: Activity,
                      href: `/api-activity?documentId=${encodeURIComponent(document.id)}`,
                    },
                  ]
                : []),
            ],
          },
          {
            id: "network",
            heading: t`Peppol network`,
            actions: recipient
              ? [
                  {
                    key: `verify:${recipient}`,
                    label: t`Verify recipient ${recipient}`,
                    icon: BadgeCheck,
                    href: `/network-tools?recipient=${encodeURIComponent(recipient)}`,
                  },
                ]
              : [],
          },
        ];
        return actionGroups;
      },
      renderResult: (result) =>
        result.scope === "companies" ? (
          <CompanyResult data={result.data as CompanyResultData} />
        ) : (
          <DocumentResult data={result.data as DocumentResultData} />
        ),
    };
  }, [t, canReadDocuments, canReadCompanies, canSend, canReadApiRequests]);
}

function DocumentResult({ data }: { data: DocumentResultData }) {
  const { t, language } = useTranslation();
  const createdAt = new Date(data.createdAt);
  const sameYear = createdAt.getFullYear() === new Date().getFullYear();
  const date = new Intl.DateTimeFormat(language, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(createdAt);
  const party = data.counterparty
    ? data.direction === "outgoing"
      ? t`to ${data.counterparty}`
      : t`from ${data.counterparty}`
    : null;
  const details = [
    party,
    data.amount !== null ? formatAmount(data.amount, data.currency, language) : null,
    getDocumentStatusLabel(t, data.status),
  ].filter(Boolean);

  return (
    <>
      <span className="flex min-w-0 items-center gap-3">
        <StatusPixel {...getDocumentStatusPixel(data.status)} />
        <span className="shrink-0 font-mono text-xs text-foreground">{data.number ?? shortenId(data.id)}</span>
        <span className="truncate text-muted-foreground">{details.join(" · ")}</span>
      </span>
      <span className="shrink-0 text-table-head text-muted-foreground [text-transform:var(--table-head-transform)]">
        {date}
      </span>
    </>
  );
}

function CompanyResult({ data }: { data: CompanyResultData }) {
  return (
    <>
      <span className="flex min-w-0 items-center gap-3">
        <span className="truncate text-foreground">{data.name}</span>
        {data.peppolId && (
          <span className="hidden shrink-0 font-mono text-xs text-muted-foreground sm:inline">{data.peppolId}</span>
        )}
      </span>
      <CompanyPeppolStatusLabel status={data.status} className="shrink-0 text-xs" />
    </>
  );
}
