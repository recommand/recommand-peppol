import { useTranslation } from "@core/hooks/use-translation";
import { KpiCard } from "@peppol/components/overview/kpi-card";
import type { ComponentType } from "react";

/**
 * The UI config key under which the package that bills the team puts its quota
 * card, a component taking `OverviewQuotaCardProps`. The overview leaves the card
 * out when no package provides one, and for a playground, which has no quota.
 */
export const OVERVIEW_QUOTA_UI_CONFIG = "overview.quota";

export type OverviewQuotaCardProps = { teamId: string };
export type OverviewQuotaCard = ComponentType<OverviewQuotaCardProps>;

/**
 * The quota card while it loads. The overview shows it until it knows which
 * card the team gets, and the quota card shows the same while it loads, so
 * the skeleton stays put.
 */
export function QuotaCardSkeleton() {
  const { t } = useTranslation();
  return <KpiCard label={t`Quota`} value="" isLoading />;
}

/** A playground sends nothing over the network and has no quota. */
export function PlaygroundQuotaCard() {
  const { t } = useTranslation();
  return (
    <KpiCard
      label={t`Quota`}
      value={
        <span role="img" aria-label={t`Unlimited`}>
          ∞
        </span>
      }
      detail={t`Playgrounds have no document quota`}
    />
  );
}
