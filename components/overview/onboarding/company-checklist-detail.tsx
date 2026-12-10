import type { Companies } from "@peppol/api/companies";
import { rc } from "@recommand/lib/client";
import { useEffect, useState } from "react";

const companiesClient = rc<Companies>("peppol");

/** Under "Add your first company" in the overview's checklist: the company and its number. */
export function CompanyChecklistDetail({ teamId }: { teamId: string }) {
  const [detail, setDetail] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await companiesClient[":teamId"]["companies"].$get({ param: { teamId }, query: {} });
        const json = await response.json();
        if (cancelled || !json.success) return;
        const [company] = json.companies;
        if (!company) return;
        const number = company.vatNumber ?? company.enterpriseNumber;
        setDetail(number ? `${company.name} · ${number}` : company.name);
      } catch {
        // The step reads as done without its detail.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [teamId]);

  return detail;
}
