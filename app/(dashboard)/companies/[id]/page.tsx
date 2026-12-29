import { RequirePermission } from "@core/components/no-access";
import { PageTemplate } from "@core/components/page-template";
import { rc } from "@recommand/lib/client";
import type { Companies } from "@peppol/api/companies";
import type { GetTeamEntitlements } from "@peppol/api/teams/get-team-entitlements";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, ButtonLink } from "@core/components/ui/button";
import { toast } from "@core/components/ui/sonner";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useActiveTeam, usePermissionChecker } from "@core/hooks/user";
import { Loader2, ArrowRight, Plug, Copy } from "lucide-react";
import { FormDialog } from "@core/components/form-dialog";
import { Section } from "@core/components/section";
import { formatNumber } from "@core/lib/number-format";
import { hasRequiredCompanyDetails } from "@peppol/components/company-form-fields";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { CompanyForm } from "../../../../components/company-form";
import { CompanyIdentifiersManager } from "../../../../components/company-identifiers-manager";
import { CompanyDocumentTypesManager } from "../../../../components/company-document-types-manager";
import { CompanyNotificationsManager } from "../../../../components/company-notifications-manager";
import { CompanyIntegrationsManager } from "../../../../components/company-integrations-manager";
import { CompanyFrenchReportingManager } from "../../../../components/company-french-reporting-manager";
import type { Company, CompanyFormData } from "@peppol/types/company";
import { defaultCompanyFormData } from "@peppol/types/company";
import { Tabs, TabsList, TabsTrigger } from "@core/components/ui/tabs";
import { StatusLabel, StatusPixel } from "@core/components/ui/status-pixel";
import { DetailItem, DetailList } from "@core/components/detail-list";
import { useIsPlayground } from "@peppol/lib/client/playgrounds";
import { PEPPOL_ENTITLEMENTS } from "@peppol/lib/entitlement-ids";
import { BUILT_IN_INTEGRATIONS, getBuiltInIntegration } from "@peppol/utils/integrations";
import { ConfirmDialog } from "@core/components/confirm-dialog";
import { cleanEnterpriseNumber, cleanVatNumber } from "@peppol/utils/util";
import { useTranslation } from "@core/hooks/use-translation";
import { COUNTRIES } from "@peppol/utils/countries";
import { createRegionNames, regionDisplayName } from "@core/lib/regions";
import type { Integration } from "@peppol/types/integration";
import {
  type CompanyDocumentTypeSummary,
  type CompanyIdentifierSummary,
  type CompanyNotificationSummary,
  type DocumentCounts,
  getCompanyDocumentCounts,
  getCompanyDocumentTypes,
  getCompanyIdentifiers,
  getCompanyIntegrations,
  getCompanyNotifications,
  startOfMonth,
  useReceivingCapabilities,
} from "@peppol/components/companies/company-data";
import {
  getCompanyVerificationState,
  isPublishedOnSmp,
  useCompanyModeLabel,
  useTeamVerificationSettings,
} from "@peppol/components/companies/peppol-status";
import { VerificationCallout } from "@peppol/components/companies/verification-callout";
import { IdentifierKindLabel } from "@peppol/components/companies/company-side-panel";

const client = rc<Companies>("peppol");
const entitlementsClient = rc<GetTeamEntitlements>("v1");

type IntegrationsEntitlement = { allowed: boolean; message: string | null; actionUrl: string | null };

const TABS = ["overview", "identifiers", "document-types", "integrations", "notifications"] as const;
type Tab = (typeof TABS)[number];

/** What a tab needs to be shown, and what the user needs one of to change something on it. The overview is part of the company. */
const TAB_PERMISSIONS: Partial<Record<Tab, { read: string; change: string[] }>> = {
  identifiers: {
    read: "exchange.identifiers.read",
    change: ["exchange.identifiers.write", "exchange.identifiers.delete", "exchange.identifiers.migrate"],
  },
  "document-types": {
    read: "exchange.document_types.read",
    change: ["exchange.document_types.write", "exchange.document_types.delete"],
  },
  integrations: {
    read: "exchange.integrations.read",
    change: ["exchange.integrations.write", "exchange.integrations.delete"],
  },
  notifications: {
    read: "exchange.notification_email_addresses.read",
    change: ["exchange.notification_email_addresses.write", "exchange.notification_email_addresses.delete"],
  },
};

type Overview = {
  identifiers?: CompanyIdentifierSummary[];
  documentTypes?: CompanyDocumentTypeSummary[];
  integrations?: Integration[];
  notifications?: CompanyNotificationSummary[];
  usage?: DocumentCounts;
};

export default function Page() {
  return (
    <RequirePermission permission="exchange.companies.read">
      <CompanyDetailPage />
    </RequirePermission>
  );
}

function CompanyDetailPage() {
  const { t, language } = useTranslation();
  const regionNames = createRegionNames(language);
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const hasPermission = usePermissionChecker();
  const canEditCompany = hasPermission("exchange.companies.write");
  const canReadDocuments = hasPermission("exchange.documents.read");
  // The tabs whose contents the user may see
  const visibleTabs = TABS.filter((candidate) => {
    const permission = TAB_PERMISSIONS[candidate];
    return !permission || hasPermission(permission.read);
  });
  const canReadIdentifiers = visibleTabs.includes("identifiers");
  const canReadDocumentTypes = visibleTabs.includes("document-types");
  const canReadIntegrations = visibleTabs.includes("integrations");
  const canReadNotifications = visibleTabs.includes("notifications");
  const tab: Tab = visibleTabs.includes(searchParams.get("tab") as Tab) ? (searchParams.get("tab") as Tab) : "overview";
  const [company, setCompany] = useState<Company | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [formData, setFormData] = useState<CompanyFormData>(defaultCompanyFormData);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [integrationsEntitlement, setIntegrationsEntitlement] = useState<IntegrationsEntitlement | null>(null);
  const [isVerified, setIsVerified] = useState<boolean | null>(null);
  const [overview, setOverview] = useState<Overview>({});
  const activeTeam = useActiveTeam();
  const isPlayground = useIsPlayground();
  const settings = useTeamVerificationSettings();
  const capabilities = useReceivingCapabilities();
  const modeLabel = useCompanyModeLabel();
  const verificationPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const currentCompany = company ? { ...company, isVerified: isVerified ?? company.isVerified } : null;
  const verification = currentCompany
    ? getCompanyVerificationState(currentCompany, settings)
    : { enforced: false, required: false };
  const published = currentCompany ? isPublishedOnSmp(currentCompany, settings) : false;
  const countryChanged = Boolean(company && formData.country !== company.country);
  const verificationIdentityChanged = Boolean(
    currentCompany?.isVerified &&
      company &&
      (cleanEnterpriseNumber(formData.enterpriseNumber) !== cleanEnterpriseNumber(company.enterpriseNumber) ||
        cleanVatNumber(formData.vatNumber) !== cleanVatNumber(company.vatNumber))
  );
  const integrationsAvailable = integrationsEntitlement !== null && (isPlayground || integrationsEntitlement.allowed);

  useEffect(() => {
    if (id && activeTeam?.id) {
      fetchCompany();
      fetchIntegrationsEntitlement();
    }
  }, [id, activeTeam?.id]);

  useEffect(() => {
    if (verification.required) {
      verificationPollRef.current = setInterval(pollVerificationStatus, 1000);
    }
    return () => {
      if (verificationPollRef.current) {
        clearInterval(verificationPollRef.current);
        verificationPollRef.current = null;
      }
    };
  }, [verification.required]);

  const fetchOverview = useCallback(async () => {
    if (!id || !activeTeam?.id) return;
    const teamId = activeTeam.id;
    const set = <K extends keyof Overview>(key: K) => (value: Overview[K]) =>
      setOverview((prev) => ({ ...prev, [key]: value }));
    if (canReadIdentifiers) getCompanyIdentifiers(teamId, id).then(set("identifiers")).catch(() => set("identifiers")([]));
    if (canReadDocumentTypes) getCompanyDocumentTypes(teamId, id).then(set("documentTypes")).catch(() => set("documentTypes")([]));
    if (canReadNotifications) getCompanyNotifications(teamId, id).then(set("notifications")).catch(() => set("notifications")([]));
    if (canReadIntegrations) getCompanyIntegrations(teamId, id).then(set("integrations")).catch(() => set("integrations")([]));
    if (canReadDocuments) getCompanyDocumentCounts(teamId, id, startOfMonth()).then(set("usage")).catch(() => undefined);
  }, [id, activeTeam?.id, canReadDocuments, canReadDocumentTypes, canReadIdentifiers, canReadIntegrations, canReadNotifications]);

  // The managers on the other tabs change what the overview and the tab counts show.
  useEffect(() => {
    fetchOverview();
  }, [fetchOverview, tab]);

  const fetchCompany = async () => {
    if (!id || !activeTeam?.id) return;

    try {
      setIsLoading(true);
      const response = await client[":teamId"]["companies"][":companyId"].$get({
        param: { teamId: activeTeam.id, companyId: id },
      });
      const json = await response.json();

      if (!json.success) {
        toast.error(stringifyActionFailure(json.errors));
        navigate("/companies");
        return;
      }

      const companyData = json.company as Company;
      setCompany(companyData);
      setFormData(companyData);
      setIsVerified(companyData.isVerified);
    } catch (error) {
      console.error("Error fetching company:", error);
      toast.error(t`Failed to load company`);
      navigate("/companies");
    } finally {
      setIsLoading(false);
    }
  };

  const pollVerificationStatus = async () => {
    if (!id || !activeTeam?.id) return;
    try {
      const response = await client[":teamId"]["companies"][":companyId"].$get({
        param: { teamId: activeTeam.id, companyId: id },
      });
      const json = await response.json();
      if (json.success) {
        setIsVerified((json.company as Company).isVerified);
      }
    } catch {}
  };

  const fetchIntegrationsEntitlement = async () => {
    if (!activeTeam?.id) return;

    try {
      const response = await entitlementsClient[":teamId"].entitlements.$get({
        param: { teamId: activeTeam.id },
      });
      const data = await response.json();
      const entitlement = data.success
        ? data.entitlements.find((candidate) => candidate.entitlementId === PEPPOL_ENTITLEMENTS.INTEGRATIONS)
        : undefined;
      setIntegrationsEntitlement(
        entitlement
          ? { allowed: entitlement.allowed, message: entitlement.message, actionUrl: entitlement.actionUrl }
          : { allowed: false, message: null, actionUrl: null }
      );
    } catch (error) {
      console.error("Error fetching entitlements:", error);
      setIntegrationsEntitlement({ allowed: false, message: null, actionUrl: null });
    }
  };

  const handleCompanyUpdate = async () => {
    if (!activeTeam?.id || !company) return false;

    const response = await client[":teamId"]["companies"][":companyId"].$put({
      param: { teamId: activeTeam.id, companyId: company.id },
      json: { ...formData },
    });

    const json = await response.json();
    if (!json.success) {
      throw new Error(stringifyActionFailure(json.errors));
    }

    const companyData = json.company as Company;
    setCompany(companyData);
    setFormData(companyData);
    setIsVerified(companyData.isVerified);
    fetchOverview();
    toast.success(t`Company updated successfully`);
  };

  const handleDeleteCompany = async () => {
    if (!activeTeam?.id || !company) return false;

    const response = await client[":teamId"]["companies"][":companyId"].$delete({
      param: { teamId: activeTeam.id, companyId: company.id },
    });

    const json = await response.json();
    if (!json.success) {
      throw new Error(stringifyActionFailure(json.errors));
    }

    toast.success(t`Company deleted successfully`);
    navigate("/companies");
  };

  const setTab = (next: Tab) => {
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        if (next === "overview") params.delete("tab");
        else params.set("tab", next);
        return params;
      },
      { replace: true }
    );
  };

  if (isLoading) {
    return (
      <PageTemplate
        breadcrumbs={[{ label: t`Companies`, href: "/companies" }, { label: t`Loading...` }]}
        description={t`Loading company details...`}
      >
        <div className="flex h-96 items-center justify-center">
          <Loader2 className="size-8 animate-spin text-muted-foreground" />
        </div>
      </PageTemplate>
    );
  }

  if (!company || !currentCompany) {
    return (
      <PageTemplate
        breadcrumbs={[{ label: t`Companies`, href: "/companies" }, { label: t`Not found` }]}
        description={t`Company not found`}
      >
        <div className="flex h-96 items-center justify-center">
          <div className="text-center">
            <div className="mb-4 text-lg">{t`Company not found`}</div>
            <Button onClick={() => navigate("/companies")}>{t`Back to companies`}</Button>
          </div>
        </div>
      </PageTemplate>
    );
  }

  const countryInfo = COUNTRIES.find((entry) => entry.code === company.country);
  const countryName = countryInfo ? regionDisplayName(regionNames, countryInfo.code, countryInfo.name) : company.country;
  const statusText = verification.required
    ? t`Waiting for verification`
    : company.isSmpRecipient
      ? t`Receiving on Peppol`
      : t`Sending on Peppol`;
  const subtitle = [statusText, company.vatNumber ?? company.enterpriseNumber, company.city].filter(Boolean).join(" · ");
  const tabLabel = (label: string, count?: number) => (
    <>
      {label}
      {count !== undefined && <span className="text-xs tabular-nums text-muted-foreground">{count}</span>}
    </>
  );
  const manageLink = (target: Tab) => (
    <ButtonLink variant="link" size="sm" className="font-normal text-foreground" render={<Link to={`?tab=${target}`} replace />}>
      {(TAB_PERMISSIONS[target]?.change ?? []).some(hasPermission) ? t`Manage` : t`Details`}
    </ButtonLink>
  );

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Companies`, href: "/companies" }, { label: company.name }]}
      description={subtitle}
      controls={
        canEditCompany ? (
          <FormDialog
            open={isEditOpen}
            onOpenChange={setIsEditOpen}
            onClosed={() => setFormData(company)}
            size="md"
            title={t`Edit company`}
            submitLabel={t`Save`}
            canSubmit={hasRequiredCompanyDetails(formData) && Boolean(formData.country)}
            onSubmit={handleCompanyUpdate}
            trigger={<Button variant="outline">{t`Edit company`}</Button>}
          >
            <CompanyForm
              company={formData}
              onChange={(data) => setFormData(data as CompanyFormData)}
              showEnterpriseNumberForBelgianCompanies={true}
              showVerificationWarning={verificationIdentityChanged}
              showCountryChangeWarning={countryChanged}
            />
          </FormDialog>
        ) : undefined
      }
    >
      <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
        <TabsList variant="line" className="-mx-gutter w-auto justify-start overflow-x-auto px-gutter">
          <TabsTrigger value="overview" className="font-normal">
            {t`Overview`}
          </TabsTrigger>
          {canReadIdentifiers && (
            <TabsTrigger value="identifiers" className="font-normal">
              {tabLabel(t`Peppol identifiers`, overview.identifiers?.length)}
            </TabsTrigger>
          )}
          {canReadDocumentTypes && (
            <TabsTrigger value="document-types" className="font-normal">
              {tabLabel(t`Document types`, overview.documentTypes?.length)}
            </TabsTrigger>
          )}
          {canReadIntegrations && (
            <TabsTrigger value="integrations" className="font-normal">
              {tabLabel(t`Integrations`, integrationsAvailable ? overview.integrations?.length : undefined)}
            </TabsTrigger>
          )}
          {canReadNotifications && (
            <TabsTrigger value="notifications" className="font-normal">
              {tabLabel(t`Notifications`, overview.notifications?.length)}
            </TabsTrigger>
          )}
        </TabsList>
      </Tabs>

      <div className="pt-2">
        {verification.required && activeTeam && (
          <VerificationCallout
            teamId={activeTeam.id}
            company={company}
            enforced={verification.enforced}
            className="mb-6 max-w-3xl"
          />
        )}

        {tab === "overview" && activeTeam && (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
            <div className="flex min-w-0 flex-col gap-4">
              {canReadDocuments && (
                <Section title={t`Usage this month`}>
                  <div className="flex flex-wrap gap-x-2 gap-y-4">
                    {(
                      [
                        [t`Sent`, overview.usage?.sent],
                        [t`Received`, overview.usage?.received],
                        [t`Failed`, overview.usage?.failed],
                      ] as const
                    ).map(([label, value]) => (
                      <div key={label} className="flex w-30 flex-col gap-1">
                        <span className="text-xs font-medium text-muted-foreground">{label}</span>
                        <span className="text-2xl font-semibold tracking-tight tabular-nums">
                          {value === undefined ? "–" : formatNumber(value, language)}
                        </span>
                      </div>
                    ))}
                  </div>
                </Section>
              )}

              {canReadIdentifiers && (
                <Section title={t`Peppol identifiers`} action={manageLink("identifiers")}>
                  {overview.identifiers === undefined ? (
                    <p className="text-sm text-muted-foreground">{t`Loading...`}</p>
                  ) : overview.identifiers.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t`No Peppol identifiers yet.`}</p>
                  ) : (
                    <ul className="flex flex-col rounded-md border">
                      {overview.identifiers.map((identifier) => (
                        <li
                          key={identifier.id}
                          className="flex items-center justify-between gap-4 border-b px-4 py-3 last:border-b-0"
                        >
                          <div className="flex min-w-0 flex-col gap-0.5">
                            <span className="truncate font-mono text-xs">
                              {identifier.scheme}:{identifier.identifier}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              <IdentifierKindLabel company={company} identifier={identifier} withScheme />
                            </span>
                          </div>
                          {company.isSmpRecipient ? (
                            published ? (
                              <StatusLabel shape="filled" tone="normal" className="shrink-0 font-normal">
                                {t`In SMP`}
                              </StatusLabel>
                            ) : (
                              <StatusLabel shape="half" tone="normal" className="shrink-0 font-normal">
                                {t`SMP pending`}
                              </StatusLabel>
                            )
                          ) : (
                            <StatusLabel shape="unknown" className="shrink-0 font-normal text-muted-foreground">
                              {t`Not in SMP`}
                            </StatusLabel>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              )}

              {canReadDocumentTypes && (
                <Section title={t`Accepted document types`} action={manageLink("document-types")}>
                  {overview.documentTypes === undefined ? (
                    <p className="text-sm text-muted-foreground">{t`Loading...`}</p>
                  ) : overview.documentTypes.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t`No document types yet.`}</p>
                  ) : (
                    <ul className="flex flex-wrap gap-x-6 gap-y-2">
                      {overview.documentTypes.map((documentType) => {
                        const capability = capabilities.find(
                          (candidate) =>
                            candidate.docTypeId === documentType.docTypeId && candidate.processId === documentType.processId
                        );
                        return (
                          <li key={documentType.id} className="flex min-w-0 items-center gap-2 text-sm">
                            <StatusPixel shape="filled" tone="normal" />
                            <span className="truncate" title={documentType.docTypeId}>
                              {capability ? t(capability.translatableTitle) : documentType.docTypeId}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {!company.isSmpRecipient && (
                    <p className="text-xs text-muted-foreground">
                      {t`The company only sends documents, so others cannot send these document types to it yet.`}
                    </p>
                  )}
                </Section>
              )}

              {company.country === "FR" && hasPermission("exchange.reporting.read") && (
                <CompanyFrenchReportingManager companyId={company.id} isVerified={currentCompany.isVerified} />
              )}
            </div>

            <div className="flex min-w-0 flex-col gap-4">
              <Section title={t`Company`}>
                <DetailList>
                  <DetailItem label={t`Legal name`}>{company.name}</DetailItem>
                  <DetailItem label={t`Street address`}>
                    {`${company.address}, ${company.postalCode} ${company.city}`}
                  </DetailItem>
                  <DetailItem label={t`Country`}>{countryName}</DetailItem>
                  {company.enterpriseNumber && (
                    <DetailItem label={t`Enterprise number`} mono>
                      {company.enterpriseNumberScheme
                        ? `${company.enterpriseNumberScheme}:${company.enterpriseNumber}`
                        : company.enterpriseNumber}
                    </DetailItem>
                  )}
                  {company.vatNumber && (
                    <DetailItem label={t`VAT number`} mono>
                      {company.vatNumber}
                    </DetailItem>
                  )}
                  {company.email && <DetailItem label={t`Email`}>{company.email}</DetailItem>}
                  {company.phone && <DetailItem label={t`Phone`}>{company.phone}</DetailItem>}
                  <DetailItem label={t`Sending and receiving`}>{modeLabel(company)}</DetailItem>
                  <DetailItem label={t`Verified`}>{currentCompany.isVerified ? t`Yes` : t`No`}</DetailItem>
                  <DetailItem label={t`Company ID`} mono>
                    <button
                      type="button"
                      className="inline-flex max-w-full items-center gap-1.5 hover:text-muted-foreground"
                      onClick={() => {
                        navigator.clipboard.writeText(company.id);
                        toast.success(t`Company ID copied to clipboard`);
                      }}
                      title={t`Copy`}
                    >
                      <span className="truncate">{company.id}</span>
                      <Copy className="size-3.5 shrink-0 text-muted-foreground" />
                    </button>
                  </DetailItem>
                </DetailList>
              </Section>

              {canReadIntegrations && (
                <Section title={t`Integrations`} action={manageLink("integrations")}>
                  {!integrationsAvailable ? (
                    <p className="text-sm text-muted-foreground">
                      {t`Connect external services to automate document processing and workflows.`}
                    </p>
                  ) : overview.integrations === undefined ? (
                    <p className="text-sm text-muted-foreground">{t`Loading...`}</p>
                  ) : overview.integrations.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t`No integrations yet.`}</p>
                  ) : (
                    <ul className="flex flex-col rounded-md border">
                      {overview.integrations.map((integration) => (
                        <li key={integration.id} className="border-b last:border-b-0">
                          <Link
                            to={`/companies/${company.id}/integrations/${integration.id}`}
                            className="flex items-center gap-3 px-4 py-3 hover:bg-accent"
                          >
                            <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-accent text-sm font-semibold">
                              {t(integration.manifest.name).charAt(0).toUpperCase()}
                            </span>
                            <span className="flex min-w-0 flex-col gap-0.5">
                              <span className="truncate text-sm">{t(integration.manifest.name)}</span>
                              {integration.manifest.description && (
                                <span className="truncate text-xs text-muted-foreground">
                                  {t(
                                    getBuiltInIntegration(integration.manifest.url)?.description ||
                                      integration.manifest.description
                                  )}
                                </span>
                              )}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              )}

              {canReadNotifications && (
                <Section title={t`Email notifications`} action={manageLink("notifications")}>
                  {overview.notifications === undefined ? (
                    <p className="text-sm text-muted-foreground">{t`Loading...`}</p>
                  ) : overview.notifications.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t`No email addresses yet.`}</p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {overview.notifications.map((notification) => (
                        <li key={notification.id} className="flex items-baseline justify-between gap-3 text-xs">
                          <span className="min-w-0 truncate">{notification.email}</span>
                          <span
                            className={
                              notification.unreachableSince ? "shrink-0 text-warning-foreground" : "shrink-0 text-muted-foreground"
                            }
                          >
                            {notification.unreachableSince
                              ? t`unreachable`
                              : notification.notifyIncoming && notification.notifyOutgoing
                                ? t`incoming and outgoing documents`
                                : notification.notifyIncoming
                                  ? t`incoming documents`
                                  : t`outgoing documents`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              )}

              {hasPermission("exchange.companies.delete") && (
                <Section
                  title={t`Delete company`}
                  description={t`The company is taken off the Peppol network, and its Peppol identifiers, settings and documents are deleted.`}
                  className="border-destructive-soft"
                >
                  <div>
                    <ConfirmDialog
                      title={t`Delete company`}
                      description={t`${company.name} is taken off the Peppol network, and its Peppol identifiers, settings and documents are deleted. This cannot be undone.`}
                      confirmButtonText={t`Delete company`}
                      confirmText={company.name}
                      onConfirm={handleDeleteCompany}
                      trigger={<Button variant="destructive">{t`Delete company`}</Button>}
                    />
                  </div>
                </Section>
              )}
            </div>
          </div>
        )}

        {tab === "identifiers" && activeTeam && (
          <CompanyIdentifiersManager
            key={`${company.id}:${company.country}:${company.isSmpRecipient}`}
            teamId={activeTeam.id}
            companyId={company.id}
            isSmpRecipient={company.isSmpRecipient}
            publishedOnSmp={published}
            onChange={fetchOverview}
          />
        )}

        {tab === "document-types" && activeTeam && (
          <CompanyDocumentTypesManager teamId={activeTeam.id} companyId={company.id} onChange={fetchOverview} />
        )}

        {tab === "notifications" && activeTeam && (
          <CompanyNotificationsManager teamId={activeTeam.id} companyId={company.id} onChange={fetchOverview} />
        )}

        {tab === "integrations" && activeTeam && integrationsEntitlement !== null && (
          integrationsAvailable ? (
            <CompanyIntegrationsManager teamId={activeTeam.id} companyId={company.id} onChange={fetchOverview} />
          ) : (
            <Section
              title={t`Integrations`}
              description={
                <>
                  {t`Connect external services to automate document processing and workflows.`}
                  {integrationsEntitlement.message && <> {t(integrationsEntitlement.message)}</>}
                </>
              }
              action={
                integrationsEntitlement.actionUrl && (
                  <Button size="sm" onClick={() => navigate(integrationsEntitlement.actionUrl!)}>
                    {t`View available plans`}
                    <ArrowRight />
                  </Button>
                )
              }
            >
              {BUILT_IN_INTEGRATIONS.length > 0 && (
                <div className="flex flex-col gap-2 text-sm">
                  <p>{t`Available integrations:`}</p>
                  <ul className="flex flex-col gap-1">
                    {BUILT_IN_INTEGRATIONS.map((integration) => (
                      <li key={integration.url} className="flex items-center gap-2 text-muted-foreground">
                        <Plug className="size-3" aria-hidden />
                        <span>{t(integration.name)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="flex flex-col gap-2 text-sm text-muted-foreground">
                <p>{t`With integrations, you can:`}</p>
                <ul className="ml-2 list-inside list-disc space-y-1">
                  <li>{t`Automatically sync documents with your accounting software`}</li>
                  <li>{t`Receive real-time notifications for incoming documents`}</li>
                  <li>{t`Streamline your document processing workflow`}</li>
                </ul>
              </div>
            </Section>
          )
        )}
      </div>
    </PageTemplate>
  );
}
