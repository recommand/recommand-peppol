import { useTranslation } from '@core/hooks/use-translation';
import {
  TOPBAR_ENVIRONMENT_UI_CONFIG,
  type TopbarEnvironmentUIConfig,
} from '@core/lib/topbar-ui-config';
import { useUIConfigActions } from '@core/lib/ui-config-store';
import { useMenuItemActions } from '@core/lib/menu-store';
import { FlaskConical } from 'lucide-react';
import { usePlayground } from '@peppol/lib/client/playgrounds';
import { useEffect } from 'react';

/**
 * Marks the top bar of a playground team: a hatched band and "Playground" in
 * front of the breadcrumbs, with what a playground is in its tooltip. A
 * playground also gets the Playground page in the menu, where simulations are run.
 */
export default function PlaygroundUI() {
  const { t } = useTranslation();
  const { setUIConfig } = useUIConfigActions();
  const playground = usePlayground();
  const isPlayground = playground?.isPlayground ?? false;
  const useTestNetwork = playground?.useTestNetwork ?? false;

  const { registerMenuItem, unregisterMenuItem } = useMenuItemActions();
  useEffect(() => {
    if (!isPlayground) {
      unregisterMenuItem('developer.playground');
      return;
    }
    registerMenuItem({
      id: 'developer.playground',
      groupId: 'developer',
      title: t`Playground`,
      icon: FlaskConical,
      href: '/playground',
      order: 3,
    });
    return () => unregisterMenuItem('developer.playground');
  }, [isPlayground, registerMenuItem, unregisterMenuItem, t]);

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
