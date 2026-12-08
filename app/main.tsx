import React, { useEffect } from "react";
import {
  Activity,
  BookOpen,
  Building,
  Database,
  FileText,
  FlaskConical,
  LayoutDashboard,
  ListChecks,
  Network,
  Tag,
  Webhook,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useMenuItemActions } from "@core/lib/menu-store";
import { useOnboardingActions } from "@core/lib/onboarding-store";
import { useUIConfigActions } from "@core/lib/ui-config-store";
import { ButtonLink } from "@core/components/ui/button";
import CompanyOnboarding from "@peppol/components/onboarding/company";
import { TeamEnvironment } from "@peppol/components/team-environment";
import type { Team } from "@core/data/teams";
import { API_KEYS_UI_CONFIG, type ApiKeysUIConfig } from "@core/lib/api-keys-ui-config";
import { SETTINGS_UI_CONFIG, type SettingsUIConfig } from "@core/lib/settings-ui-config";
import { AUTH_ASIDE_UI_CONFIG, type AuthAsideUIConfig } from "@core/lib/auth-ui-config";
import AddPlayground from "./add-playground";
import PlaygroundUI from "./playground-ui";
import { useTranslation } from "@core/hooks/use-translation";

const loginArtwork = new URL("./assets/login-undercurrent.png", import.meta.url).href;

export default function Main({ children }: { children: React.ReactNode }) {
  const { registerMenuItem, registerMenuGroup } = useMenuItemActions();
  const { registerOnboardingStep } = useOnboardingActions();
  const { setUIConfig } = useUIConfigActions();
  const { t } = useTranslation();

  useEffect(() => {
    // Sending is the app's main action, so it sits in the top bar of every
    // page rather than in the navigation.
    setUIConfig(
      "topbar.actions",
      <ButtonLink render={<Link to="/send-document" />}>{t`Send document`}</ButtonLink>,
    );

    // Under each team's name: production or playground.
    setUIConfig("team-switcher.meta", (team: Team, place: "sidebar" | "panel") => (
      <TeamEnvironment team={team} place={place} />
    ));

    // The API keys page in terms of this app: the team's environment, an
    // endpoint to try a key on, and what to keep in mind.
    setUIConfig(AUTH_ASIDE_UI_CONFIG, {
      imageSrc: loginArtwork,
      links: [
        { label: t`Docs`, href: "https://docs.recommand.eu", external: true },
        { label: t`Privacy`, href: "https://recommand.eu/en/legal/privacy" },
      ],
    } satisfies AuthAsideUIConfig);
    setUIConfig(SETTINGS_UI_CONFIG, {
      deleteTeamHint: t`Only possible without companies`,
    } satisfies SettingsUIConfig);
    setUIConfig(API_KEYS_UI_CONFIG, {
      team: (team) => <TeamEnvironment team={team} place="inline" />,
      tryItPath: "/api/v1/companies",
      goodPractice: [
        {
          title: t`One key per system`,
          description: t`Revoke one integration without touching the others. API activity shows which key did what.`,
        },
        {
          title: t`Test in the playground`,
          description: t`Playground keys only reach your playground team and never the Peppol network.`,
        },
        {
          title: t`Unused for 90 days`,
          description: t`Administrators get a reminder to revoke keys nobody uses any more.`,
        },
      ],
    } satisfies ApiKeysUIConfig);
  }, [setUIConfig, t]);

  useEffect(() => {
    // The main items come first, before analytics and the groups.
    registerMenuItem({
      id: "main.overview",
      title: t`Overview`,
      icon: LayoutDashboard,
      href: "/",
      order: -30,
    });

    registerMenuItem({
      id: "main.history",
      title: t`Documents`,
      icon: FileText,
      href: "/documents",
      order: -20,
    });

    registerMenuItem({
      id: "main.companies",
      title: t`Companies`,
      icon: Building,
      href: "/companies",
      order: -10,
    });

    // Core registers the developer group at order 20, with the API keys.
    registerMenuGroup({ id: "automation", title: t`Automation`, order: 10 });
    registerMenuGroup({ id: "legacy", title: t`Legacy`, order: 30 });

    registerMenuItem({
      id: "automation.webhooks",
      groupId: "automation",
      title: t`Rules and webhooks`,
      icon: Webhook,
      href: "/webhooks",
      order: 0,
    });

    registerMenuItem({
      id: "automation.labels",
      groupId: "automation",
      title: t`Labels`,
      icon: Tag,
      href: "/labels",
      order: 1,
    });

    registerMenuItem({
      id: "automation.delivery-log",
      groupId: "automation",
      title: t`Delivery log`,
      icon: ListChecks,
      href: "/delivery-log",
      order: 2,
    });

    registerMenuItem({
      id: "developer.api-activity",
      groupId: "developer",
      title: t`API activity`,
      icon: Activity,
      href: "/api-activity",
      order: 1,
    });

    registerMenuItem({
      id: "developer.network-tools",
      groupId: "developer",
      title: t`Network tools`,
      icon: Network,
      href: "/network-tools",
      order: 2,
    });

    registerMenuItem({
      id: "developer.playground",
      groupId: "developer",
      title: t`Playground`,
      icon: FlaskConical,
      href: "/playground",
      order: 3,
    });

    registerMenuItem({
      id: "developer.docs",
      groupId: "developer",
      title: t`Docs`,
      icon: BookOpen,
      href: "https://recommand.eu/docs",
      external: true,
      order: 4,
    });

    registerMenuItem({
      id: "legacy.supporting-data",
      groupId: "legacy",
      title: t`Customers & suppliers`,
      icon: Database,
      href: "/customers",
    });

    registerOnboardingStep({
      id: "peppol.company",
      scope: "team",
      title: t`Set up your first company`,
      description: t`Companies are the legal entities you send or receive Peppol documents for.`,
      summary: t`The legal entity you send and receive for`,
      render: ({ onComplete }) => {
        return <CompanyOnboarding onComplete={onComplete} />;
      },
    });
  }, [registerMenuItem, registerMenuGroup, registerOnboardingStep, t]);

  return (
    <>
      {children}
      <AddPlayground />
      <PlaygroundUI />
    </>
  );
}
