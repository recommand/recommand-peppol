import { useEffect, useState, useRef } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@core/components/ui/select";
import { rc } from "@recommand/lib/client";
import { useActiveTeam } from "@core/hooks/user";
import { toast } from "@core/components/ui/sonner";
import type { Companies } from "@peppol/api/companies";
import { useTranslation } from "@core/hooks/use-translation";

const companiesClient = rc<Companies>("peppol");

interface CompanySelectorProps {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  onProfilesChange?: (profiles: string[] | undefined) => void;
}

export function CompanySelector({ value, onChange, id, onProfilesChange }: CompanySelectorProps) {
  const { t } = useTranslation();
  const [companies, setCompanies] = useState<
    { id: string; name: string; availableDocumentProfiles?: string[]; peppolAddress: string | null }[]
  >([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasAutoSelected, setHasAutoSelected] = useState(false);
  const activeTeam = useActiveTeam();
  const isInitialMount = useRef(true);

  useEffect(() => {
    let cancelled = false;
    const fetchCompanies = async () => {
      if (!activeTeam?.id) {
        setCompanies([]);
        setIsLoading(false);
        return;
      }

      try {
        const response = await companiesClient[":teamId"]["companies"].$get({
          param: { teamId: activeTeam.id },
          query: {},
        });
        const json = await response.json();

        if (cancelled) return;
        if (!json.success || !Array.isArray(json.companies)) {
          toast.error(t`Failed to load companies`);
          setCompanies([]);
        } else {
          const companiesList = json.companies.map(
            (company: {
              id: string;
              name: string;
              availableDocumentProfiles?: string[];
              enterpriseNumber: string | null;
              enterpriseNumberScheme: string | null;
            }) => ({
              id: company.id,
              name: company.name,
              availableDocumentProfiles: company.availableDocumentProfiles,
              peppolAddress:
                company.enterpriseNumberScheme && company.enterpriseNumber
                  ? `${company.enterpriseNumberScheme}:${company.enterpriseNumber}`
                  : null,
            })
          );
          setCompanies(companiesList);
        }
      } catch (error) {
        if (cancelled) return;
        toast.error(t`Failed to load companies`);
        setCompanies([]);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    fetchCompanies();
    return () => { cancelled = true; };
  }, [activeTeam?.id]);

  // The first company, unless a link already chose one of the team's.
  useEffect(() => {
    if (!hasAutoSelected && companies.length > 0 && !companies.some((company) => company.id === value)) {
      onChange(companies[0].id);
      setHasAutoSelected(true);
    }
  }, [companies, hasAutoSelected, onChange]);

  const selectedCompany = companies.find((company) => company.id === value);

  useEffect(() => onProfilesChange?.(selectedCompany?.availableDocumentProfiles), [selectedCompany?.availableDocumentProfiles, onProfilesChange]);

  if (isLoading) {
    return (
      <Select disabled>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder={t`Loading companies...`} />
        </SelectTrigger>
      </Select>
    );
  }

  if (companies.length === 0) {
    return (
      <Select disabled>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder={t`No companies available`} />
        </SelectTrigger>
      </Select>
    );
  }

  return (
    <Select
      value={value}
      onValueChange={(newValue) => {
        // Skip the initial mount call with empty value
        if (isInitialMount.current && newValue === "") {
          isInitialMount.current = false;
          return;
        }

        // Only call onChange if we have a valid value and it's different
        if (newValue && newValue !== value) {
          onChange(newValue);
        }
      }}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={t`Select a company`}>
          {selectedCompany && (
            <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
              <span className="truncate">{selectedCompany.name}</span>
              {selectedCompany.peppolAddress && (
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  {selectedCompany.peppolAddress}
                </span>
              )}
            </span>
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {companies.map((company) => (
          // When the menu is narrower than a name and its Peppol ID, the name
          // gives way: the item's text may shrink ([&>div] is its text
          // element), so the check of the chosen company stays in view.
          <SelectItem
            key={company.id}
            value={company.id}
            className="[&>div]:min-w-0 [&>div]:shrink"
          >
            <span className="flex w-full min-w-0 items-center justify-between gap-3">
              <span className="truncate">{company.name}</span>
              {company.peppolAddress && (
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  {company.peppolAddress}
                </span>
              )}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
