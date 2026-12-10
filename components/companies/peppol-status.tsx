import { StatusLabel } from "@core/components/ui/status-pixel";
import { useTranslation } from "@core/hooks/use-translation";
import { useActiveTeam } from "@core/hooks/user";
import type { GetTeamExtension } from "@peppol/api/teams/get-team-extension";
import type { Company } from "@peppol/types/company";
import { isVerificationEnforced } from "@peppol/utils/playground";
import { rc } from "@recommand/lib/client";
import { useEffect, useState } from "react";

const teamsClient = rc<GetTeamExtension>("v1");

export type VerificationRequirements = "strict" | "trusted" | "lax" | null;

export type TeamVerificationSettings = {
  verificationRequirements: VerificationRequirements;
  useTestNetwork: boolean;
  isLoaded: boolean;
};

/** The active team's verification level and network, which decide whether a company has to be verified. */
export function useTeamVerificationSettings(): TeamVerificationSettings {
  const activeTeam = useActiveTeam();
  const [settings, setSettings] = useState<TeamVerificationSettings>({
    verificationRequirements: null,
    useTestNetwork: false,
    isLoaded: false,
  });

  useEffect(() => {
    if (!activeTeam?.id) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await teamsClient[":teamId"]["team-extension"].$get({
          param: { teamId: activeTeam.id },
        });
        const data = await response.json();
        if (cancelled) return;
        if (data.success) {
          setSettings({
            verificationRequirements: data.verificationRequirements,
            useTestNetwork: data.useTestNetwork,
            isLoaded: true,
          });
        } else {
          setSettings((prev) => ({ ...prev, isLoaded: true }));
        }
      } catch {
        if (!cancelled) setSettings((prev) => ({ ...prev, isLoaded: true }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTeam?.id]);

  return settings;
}

/**
 * Where a company stands on the Peppol network, derived from what the company
 * record says:
 *
 * - `unverified`: the team requires verification and it has not been done.
 *   Under a strict level the company cannot be used yet; under a lax level it
 *   works but will be deactivated without it.
 * - `receiving`: registered as a recipient and published in the SMP.
 * - `send-only`: not registered as a recipient.
 */
export type CompanyPeppolStatus = "unverified" | "receiving" | "send-only";

export type CompanyVerificationState = {
  /** Verification is required before the company can be used. */
  enforced: boolean;
  /** The company still has to be verified, whether enforced or asked for. */
  required: boolean;
};

export function getCompanyVerificationState(
  company: Pick<Company, "country" | "isVerified">,
  settings: Pick<TeamVerificationSettings, "verificationRequirements" | "useTestNetwork">
): CompanyVerificationState {
  const enforced = isVerificationEnforced({
    verificationRequirements: settings.verificationRequirements,
    country: company.country,
    useTestNetwork: settings.useTestNetwork,
  });
  const asked = settings.verificationRequirements !== null && (enforced || settings.verificationRequirements === "lax");
  return { enforced, required: asked && !company.isVerified };
}

/** Whether the company's identifiers are published in the SMP, so others can send to it. */
export function isPublishedOnSmp(
  company: Pick<Company, "country" | "isVerified" | "isSmpRecipient">,
  settings: Pick<TeamVerificationSettings, "verificationRequirements" | "useTestNetwork">
) {
  return company.isSmpRecipient && (!getCompanyVerificationState(company, settings).enforced || company.isVerified);
}

export function getCompanyPeppolStatus(
  company: Pick<Company, "country" | "isVerified" | "isSmpRecipient">,
  settings: Pick<TeamVerificationSettings, "verificationRequirements" | "useTestNetwork">
): CompanyPeppolStatus {
  if (getCompanyVerificationState(company, settings).required) return "unverified";
  if (company.isSmpRecipient) return "receiving";
  return "send-only";
}

export function useCompanyPeppolStatusLabels(): Record<CompanyPeppolStatus, string> {
  const { t } = useTranslation();
  return {
    unverified: t`Not verified`,
    receiving: t`Receiving`,
    "send-only": t`Send only`,
  };
}

export function CompanyPeppolStatusLabel({ status, className }: { status: CompanyPeppolStatus; className?: string }) {
  const labels = useCompanyPeppolStatusLabels();
  if (status === "unverified") {
    return (
      <StatusLabel shape="outline" tone="normal" className={className}>
        {labels.unverified}
      </StatusLabel>
    );
  }
  if (status === "receiving") {
    return (
      <StatusLabel shape="filled" tone="positive" className={className}>
        {labels.receiving}
      </StatusLabel>
    );
  }
  return (
    <StatusLabel shape="filled" tone="normal" className={className}>
      {labels["send-only"]}
    </StatusLabel>
  );
}

/** The words of the choice between sending only, and sending and receiving, as `CompanyModeChoice` offers it. */
export function useCompanyModeLabel() {
  const { t } = useTranslation();
  return (company: Pick<Company, "isSmpRecipient">) =>
    company.isSmpRecipient ? t`Send and receive documents` : t`Send documents only`;
}
