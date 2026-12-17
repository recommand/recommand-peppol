import { FormField } from "@core/components/form-section";
import { Button } from "@core/components/ui/button";
import { Input } from "@core/components/ui/input";
import { useTranslation } from "@core/hooks/use-translation";
import { useActiveTeam } from "@core/hooks/user";
import type { SearchDirectory } from "@peppol/api/recipients/search-directory";
import { getDocumentTypeName } from "@peppol/utils/document-type-lookup";
import { rc } from "@recommand/lib/client";
import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { TEAM_HEADER } from "./check-recipient";
import { parseRecipientInput } from "./recipient-input";

const client = rc<SearchDirectory>("peppol");

type Match = { name: string; peppolAddress: string; supportedDocumentTypes: string[] };

type Search =
  | { state: "idle" }
  | { state: "searching"; query: string }
  | { state: "done"; query: string; matches: Match[] }
  | { state: "unavailable"; query: string };

const SHOWN_DOCUMENT_TYPES = 4;

/**
 * Directory search: finds participants in the Peppol Directory by name or
 * identifier. The query is kept in the URL, and choosing a match checks it on
 * Verify recipient.
 */
export function DirectorySearch() {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedQuery = searchParams.get("q") ?? "";
  const [query, setQuery] = useState(requestedQuery);
  const [search, setSearch] = useState<Search>({ state: "idle" });
  const [runCount, setRunCount] = useState(0);

  useEffect(() => {
    setQuery(requestedQuery);
  }, [requestedQuery]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runCount searches again when the same search is asked for.
  useEffect(() => {
    const teamId = activeTeam?.id;
    const trimmed = requestedQuery.trim();
    if (!teamId || !trimmed) {
      setSearch({ state: "idle" });
      return;
    }
    let cancelled = false;
    setSearch({ state: "searching", query: trimmed });
    const run = async () => {
      try {
        const response = await client["search-peppol-directory"].$post(
          { json: { query: trimmed } },
          { headers: { [TEAM_HEADER]: teamId } },
        );
        const json = (await response.json()) as { success: boolean; results?: Match[] };
        if (cancelled) return;
        setSearch(
          json.success
            ? { state: "done", query: trimmed, matches: json.results ?? [] }
            : { state: "unavailable", query: trimmed },
        );
      } catch {
        if (!cancelled) setSearch({ state: "unavailable", query: trimmed });
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [activeTeam?.id, requestedQuery, runCount]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setSearchParams(
      (params) => {
        const updated = new URLSearchParams(params);
        if (query.trim()) updated.set("q", query.trim());
        else updated.delete("q");
        return updated;
      },
      { replace: false },
    );
    setRunCount((count) => count + 1);
  };

  const verify = (address: string) => setSearchParams(new URLSearchParams({ recipient: address }));

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={handleSubmit} className="flex flex-col gap-2">
        <div className="flex flex-wrap items-end gap-3">
          <FormField label={t`Name or identifier`} htmlFor="directory-query" className="w-full sm:w-96">
            <Input
              id="directory-query"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t`Company name, VAT number or Peppol ID`}
              autoComplete="off"
            />
          </FormField>
          <Button type="submit" disabled={!query.trim() || search.state === "searching"}>
            {search.state === "searching" ? t`Searching…` : t`Search`}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {t`Searches the Peppol Directory. Only participants that publish a directory entry are listed.`}
        </p>
      </form>

      {search.state === "idle" && (
        <p className="text-sm text-muted-foreground">
          {t`Find a recipient's Peppol ID when you only know who they are, then check what it can receive.`}
        </p>
      )}
      {search.state === "searching" && (
        <p className="text-sm text-muted-foreground">{t`Searching the Peppol Directory for ${search.query}…`}</p>
      )}
      {search.state === "unavailable" && (
        <div className="rounded-lg border bg-surface px-4 py-3 text-sm">
          {t`The Peppol Directory cannot be reached right now. Try again in a moment, or check a Peppol ID on Verify recipient.`}
        </div>
      )}
      {search.state === "done" && search.matches.length === 0 && (
        <NoMatches query={search.query} onVerify={verify} />
      )}
      {search.state === "done" && search.matches.length > 0 && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            {search.matches.length === 1
              ? t`1 participant matches ${search.query}.`
              : t`${search.matches.length} participants match ${search.query}.`}
          </p>
          <ul className="flex flex-col divide-y rounded-lg border">
            {search.matches.map((match) => (
              <MatchRow key={match.peppolAddress} match={match} onVerify={verify} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function MatchRow({ match, onVerify }: { match: Match; onVerify: (address: string) => void }) {
  const { t } = useTranslation();
  const names = [...new Set(match.supportedDocumentTypes.map(getDocumentTypeName))];
  const shown = names.slice(0, SHOWN_DOCUMENT_TYPES);
  const more = names.length - shown.length;
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-5 py-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="font-medium">{match.name || t`No name in the directory`}</span>
        <span className="font-mono text-xs break-all text-muted-foreground">{match.peppolAddress}</span>
        {shown.length > 0 && (
          <span className="text-xs text-muted-foreground">
            {shown.join(" · ")}
            {more > 0 && ` · ${t`${more} more`}`}
          </span>
        )}
      </div>
      <Button variant="outline" size="sm" onClick={() => onVerify(match.peppolAddress)}>
        {t`Verify recipient`}
      </Button>
    </li>
  );
}

function NoMatches({ query, onVerify }: { query: string; onVerify: (address: string) => void }) {
  const { t } = useTranslation();
  const parsed = parseRecipientInput(query);
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-surface px-4 py-3 text-sm">
      <p>
        {t`Nothing in the Peppol Directory matches ${query}. Listing in the directory is optional, so the participant may still be reachable: check its Peppol ID or VAT number on Verify recipient.`}
      </p>
      {(parsed.kind === "address" || (parsed.kind === "choose" && parsed.suggestions.length > 0)) && (
        <div>
          <Button variant="outline" size="sm" onClick={() => onVerify(query)}>
            {t`Verify ${query}`}
          </Button>
        </div>
      )}
    </div>
  );
}
