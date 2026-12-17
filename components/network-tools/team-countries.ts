import type { Companies } from "@peppol/api/companies";
import { rc } from "@recommand/lib/client";
import { useEffect, useState } from "react";

const companiesClient = rc<Companies>("peppol");

/** The countries of the team's own companies, so suggestions for those countries come first. */
export function useTeamCountries(teamId: string | undefined): string[] {
  const [countries, setCountries] = useState<string[]>([]);
  useEffect(() => {
    if (!teamId) {
      setCountries([]);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const response = await companiesClient[":teamId"].companies.$get({ param: { teamId }, query: {} });
        const json = await response.json();
        if (cancelled || !json.success || !Array.isArray(json.companies)) return;
        setCountries([...new Set(json.companies.map((company: { country: string }) => company.country))]);
      } catch {
        // Without them the suggestions are only ordered by country name.
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [teamId]);
  return countries;
}
