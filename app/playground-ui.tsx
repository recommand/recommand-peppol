import { useTranslation } from '@core/hooks/use-translation';
import {
  TOPBAR_ENVIRONMENT_UI_CONFIG,
  type TopbarEnvironmentUIConfig,
} from '@core/lib/topbar-ui-config';
import { useUIConfigActions } from '@core/lib/ui-config-store';
import type { ActiveTeamIsPlayground } from '@core/lib/onboarding-step-filters';
import { ACTIVE_TEAM_IS_PLAYGROUND_UI_CONFIG } from '@core/lib/onboarding-store';
import { useIsNamingNewTeam } from '@core/lib/new-team-store';
import { usePlayground } from '@peppol/lib/client/playgrounds';
import { useEffect } from 'react';

/**
 * Marks the top bar of a playground team: a hatched band and "Playground" in
 * front of the breadcrumbs, with what a playground is in its tooltip.
 */
export default function PlaygroundUI() {
  const { t } = useTranslation();
  const { setUIConfig } = useUIConfigActions();
  const playground = usePlayground();
  const isPlayground = playground?.isPlayground ?? false;
  const useTestNetwork = playground?.useTestNetwork ?? false;

  // While a new team is being named, the playground is still the active team,
  // but the steps shown are those of the new team, which is not a playground.
  // Until the answer for the active team is there, it is unknown, so steps
  // that a playground skips do not show for one in the meantime.
  const isNamingNewTeam = useIsNamingNewTeam();
  const activeTeamIsPlayground: ActiveTeamIsPlayground = isNamingNewTeam
    ? false
    : playground === undefined
      ? 'unknown'
      : isPlayground;
  useEffect(() => {
    setUIConfig(ACTIVE_TEAM_IS_PLAYGROUND_UI_CONFIG, activeTeamIsPlayground);
  }, [activeTeamIsPlayground, setUIConfig]);

  useEffect(() => {
    if (!isPlayground) {
      setUIConfig(TOPBAR_ENVIRONMENT_UI_CONFIG, null);
      return;
    }
    const testNetworkText = useTestNetwork
      ? t`This playground is connected to the Peppol test network.`
      : t`This playground is not connected to the Peppol test network.`;
    setUIConfig(TOPBAR_ENVIRONMENT_UI_CONFIG, {
      label: t`Playground`,
      description: t`A playground is used to test the Recommand API without affecting production data or communicating over the Peppol network. ${testNetworkText} You can switch to a production environment by clicking the team switcher in the top left.`,
    } satisfies TopbarEnvironmentUIConfig);
    return () => setUIConfig(TOPBAR_ENVIRONMENT_UI_CONFIG, null);
  }, [isPlayground, useTestNetwork, setUIConfig, t]);

  return null;
}
