import React, { useEffect } from "react";
import {
  BookOpen,
  BookUser,
  Building2,
  FileText,
  LayoutDashboard,
  Tag,
  Workflow,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { SETTINGS_MENU_PREFIX } from "@core/components/settings-tabs";
import { useMenuItemActions } from "@core/lib/menu-store";
import { useOnboardingActions } from "@core/lib/onboarding-store";
import { usePermissionChecker } from "@core/hooks/user";
import { useUIConfigActions } from "@core/lib/ui-config-store";
import { ButtonLink } from "@core/components/ui/button";
import CompanyOnboarding from "@peppol/components/onboarding/company";
import { NotificationPointers } from "@peppol/components/notification-pointers";
import { TeamEnvironment } from "@peppol/components/team-environment";
import type { Team } from "@core/data/teams";
import { API_KEYS_UI_CONFIG, type ApiKeysUIConfig } from "@core/lib/api-keys-ui-config";
import { SETTINGS_UI_CONFIG, type SettingsUIConfig } from "@core/lib/settings-ui-config";
import { AUTH_ASIDE_UI_CONFIG, type AuthAsideUIConfig } from "@core/lib/auth-ui-config";
import { NOTIFICATION_SETTINGS_UI_CONFIG, type NotificationSettingsUIConfig } from "@core/lib/notification-settings-ui-config";
import { NOTIFICATION_SETTINGS_PATH } from "@core/lib/notifications/settings-path";
import { TOPBAR_ACTIONS_UI_CONFIG } from "@core/lib/topbar-ui-config";
import AddPlayground from "./add-playground";
import PlaygroundUI from "./playground-ui";
import { useTranslation } from "@core/hooks/use-translation";
import { rc } from "@recommand/lib/client";
import type { Companies } from "@peppol/api/companies";
import { CompanyChecklistDetail } from "@peppol/components/overview/onboarding/company-checklist-detail";
import { useIsChecklistShown } from "@peppol/components/overview/onboarding/checklist-visibility";

const companiesClient = rc<Companies>("peppol");

const loginArtwork = new URL("./assets/login-undercurrent.png", import.meta.url).href;

/**
 * Sending is the app's main action. It sits in the top bar where documents
 * are the subject: the overview and the documents list. A document's own page
 * has its own actions, and other pages are about other things. While the
 * overview shows the onboarding checklist, the checklist says what to do next.
 */
function SendDocumentAction() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const isChecklistShown = useIsChecklistShown();
  const hasPermission = usePermissionChecker();
  // The same as the page it opens: sending starts with choosing the company.
  const canSend = hasPermission("exchange.documents.send") && hasPermission("exchange.companies.read");
  const path = pathname.replace(/\/+$/, "") || "/";
  if (!canSend || (path !== "/" && path !== "/documents")) return null;
  if (path === "/" && isChecklistShown) return null;
  return <ButtonLink render={<Link to="/send-document" />}>{t`Send document`}</ButtonLink>;
}

export default function Main({ children }: { children: React.ReactNode }) {
  const { registerMenuItem, registerMenuGroup } = useMenuItemActions();
  const { registerOnboardingStep } = useOnboardingActions();
  const { setUIConfig } = useUIConfigActions();
  const { t } = useTranslation();

  useEffect(() => {
    setUIConfig(TOPBAR_ACTIONS_UI_CONFIG, <SendDocumentAction />);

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
      // The same rule as the server's: a team with companies cannot be deleted.
      getDeleteTeamBlocker: async (teamId) => {
        const response = await companiesClient[":teamId"].companies.$get({ param: { teamId }, query: {} });
        const json = await response.json();
        return json.success && json.companies.length > 0
          ? t`This team still has companies. Delete them first.`
          : null;
      },
    } satisfies SettingsUIConfig);
    setUIConfig(NOTIFICATION_SETTINGS_UI_CONFIG, {
      aside: <NotificationPointers />,
      coverage: t`They cover all companies in this team.`,
    } satisfies NotificationSettingsUIConfig);
    setUIConfig(API_KEYS_UI_CONFIG, {
      team: (team) => <TeamEnvironment team={team} place="inline" />,
      tryItPath: "/api/v1/companies",
      goodPractice: [
        {
          title: t`One key per system`,
          description: t`Revoke one integration without touching the others.`,
        },
        {
          title: t`Test in the playground`,
          description: t`Playground keys only reach your playground team and never the Peppol network.`,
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
      requiredPermission: "exchange.documents.read",
      order: -30,
    });

    registerMenuItem({
      id: "main.history",
      title: t`Documents`,
      icon: FileText,
      href: "/documents",
      requiredPermission: "exchange.documents.read",
      order: -20,
    });

    registerMenuItem({
      id: "main.companies",
      title: t`Companies`,
      icon: Building2,
      href: "/companies",
      requiredPermission: "exchange.companies.read",
      order: -10,
    });

    // Core registers the developer group at order 20, with the API keys.
    registerMenuGroup({ id: "automation", title: t`Automation`, order: 10 });
    registerMenuGroup({ id: "legacy", title: t`Legacy`, order: 30 });

    registerMenuItem({
      id: "automation.webhooks",
      groupId: "automation",
      title: t`Rules and webhooks`,
      icon: Workflow,
      href: "/webhooks",
      requiredPermission: "core.rules.read",
      order: 0,
    });

    // A tab of the settings area, between the team and billing.
    registerMenuItem({
      id: `${SETTINGS_MENU_PREFIX}notifications`,
      title: t`Notifications`,
      href: NOTIFICATION_SETTINGS_PATH,
      order: 5,
    });

    registerMenuItem({
      id: "automation.labels",
      groupId: "automation",
      title: t`Labels`,
      icon: Tag,
      href: "/labels",
      requiredPermission: "exchange.labels.read",
      order: 1,
    });

    registerMenuItem({
      id: "developer.docs",
      groupId: "developer",
      title: t`Docs`,
      icon: BookOpen,
      href: "https://docs.recommand.eu",
      external: true,
      order: 4,
    });

    registerMenuItem({
      id: "legacy.supporting-data",
      groupId: "legacy",
      title: t`Customers & suppliers`,
      icon: BookUser,
      href: "/customers",
      requiredPermission: ["exchange.customers.read", "exchange.suppliers.read"],
    });

    registerOnboardingStep({
      id: "peppol.company",
      scope: "team",
      requiredPermissions: ["exchange.companies.write"],
      title: t`Your first company`,
      description: t`The legal entity you send and receive Peppol documents for.`,
      summary: t`The legal entity you send and receive for`,
      checklist: { title: t`Add your first company`, Detail: CompanyChecklistDetail },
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
