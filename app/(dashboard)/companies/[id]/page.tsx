import { PageTemplate } from "@core/components/page-template";
import { rc } from "@recommand/lib/client";
import type { Companies } from "@peppol/api/companies";
import type { GetTeamEntitlements } from "@peppol/api/teams/get-team-entitlements";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@core/components/ui/button";
import { toast } from "@core/components/ui/sonner";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useActiveTeam } from "@core/hooks/user";
import { Loader2, ArrowRight, Plug, Copy } from "lucide-react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { CompanyForm } from "../../../../components/company-form";
import { CompanyIdentifiersManager } from "../../../../components/company-identifiers-manager";
import { CompanyDocumentTypesManager } from "../../../../components/company-document-types-manager";
import { CompanyNotificationsManager } from "../../../../components/company-notifications-manager";
import { CompanyIntegrationsManager } from "../../../../components/company-integrations-manager";
import { CompanyFrenchReportingManager } from "../../../../components/company-french-reporting-manager";
import type { Company, CompanyFormData } from "@peppol/types/company";
import { defaultCompanyFormData } from "@peppol/types/company";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@core/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@core/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@core/components/ui/tabs";
import { StatusLabel, StatusPixel } from "@core/components/ui/status-pixel";
import { DetailItem, DetailList, DetailSection } from "@core/components/detail-list";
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
  useTeamVerificationSettings,
} from "@peppol/components/companies/peppol-status";
import { VerificationCallout } from "@peppol/components/companies/verification-callout";
import { IdentifierKindLabel } from "@peppol/components/companies/company-side-panel";

const client = rc<Companies>("peppol");
const entitlementsClient = rc<GetTeamEntitlements>("v1");

type IntegrationsEntitlement = { allowed: boolean; message: string | null; actionUrl: string | null };

const TABS = ["overview", "identifiers", "document-types", "integrations", "notifications"] as const;
type Tab = (typeof TABS)[number];

type Overview = {
  identifiers?: CompanyIdentifierSummary[];
  documentTypes?: CompanyDocumentTypeSummary[];
  integrations?: Integration[];
  notifications?: CompanyNotificationSummary[];
  usage?: DocumentCounts;
};

export default function CompanyDetailPage() {
  const { t, language } = useTranslation();
  const regionNames = createRegionNames(language);
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: Tab = TABS.includes(searchParams.get("tab") as Tab) ? (searchParams.get("tab") as Tab) : "overview";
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
    getCompanyIdentifiers(teamId, id).then(set("identifiers")).catch(() => set("identifiers")([]));
    getCompanyDocumentTypes(teamId, id).then(set("documentTypes")).catch(() => set("documentTypes")([]));
    getCompanyNotifications(teamId, id).then(set("notifications")).catch(() => set("notifications")([]));
    getCompanyIntegrations(teamId, id).then(set("integrations")).catch(() => set("integrations")([]));
    getCompanyDocumentCounts(teamId, id, startOfMonth()).then(set("usage")).catch(() => undefined);
  }, [id, activeTeam?.id]);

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
    if (!activeTeam?.id || !company) return;

    try {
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
      setIsEditOpen(false);
      fetchOverview();
      toast.success(t`Company updated successfully`);
    } catch (error) {
      console.error(error);
      toast.error(t`Failed to update company. (${error instanceof Error ? error.message : String(error)})`);
    }
  };

  const handleDeleteCompany = async () => {
    if (!activeTeam?.id || !company) return;

    try {
      const response = await client[":teamId"]["companies"][":companyId"].$delete({
        param: { teamId: activeTeam.id, companyId: company.id },
      });

      const json = await response.json();
      if (!json.success) {
        throw new Error(stringifyActionFailure(json.errors));
      }

      toast.success(t`Company deleted successfully`);
      navigate("/companies");
    } catch (error) {
      toast.error(t`Failed to delete company: ${error}`);
    }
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
        breadcrumbs={[{ label: t`Companies`, href: "/companies" }, { label: t`Not Found` }]}
        description={t`Company not found`}
      >
        <div className="flex h-96 items-center justify-center">
          <div className="text-center">
            <div className="mb-4 text-lg">{t`Company not found`}</div>
            <Button onClick={() => navigate("/companies")}>{t`Back to Companies`}</Button>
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
  const editCompanyButton = (
    <Button variant="outline" onClick={() => setIsEditOpen(true)}>
      {t`Edit company`}
    </Button>
  );

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Companies`, href: "/companies" }, { label: company.name }]}
      description={subtitle}
      controls={editCompanyButton}
    >
      <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t`Edit company`}</DialogTitle>
          </DialogHeader>
          <CompanyForm
            company={formData}
            onChange={(data) => setFormData(data as CompanyFormData)}
            onSubmit={handleCompanyUpdate}
            onCancel={() => {
              setFormData(company);
              setIsEditOpen(false);
            }}
            isEditing={true}
            showEnterpriseNumberForBelgianCompanies={true}
            showVerificationWarning={verificationIdentityChanged}
            showCountryChangeWarning={countryChanged}
          />
        </DialogContent>
      </Dialog>

      <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
        <TabsList variant="line" className="-mx-gutter w-auto justify-start overflow-x-auto px-gutter">
          <TabsTrigger value="overview" className="font-normal">
            {t`Overview`}
          </TabsTrigger>
          <TabsTrigger value="identifiers" className="font-normal">
            {tabLabel(t`Identifiers`, overview.identifiers?.length)}
          </TabsTrigger>
          <TabsTrigger value="document-types" className="font-normal">
            {tabLabel(t`Document types`, overview.documentTypes?.length)}
          </TabsTrigger>
          <TabsTrigger value="integrations" className="font-normal">
            {tabLabel(t`Integrations`, integrationsAvailable ? overview.integrations?.length : undefined)}
          </TabsTrigger>
          <TabsTrigger value="notifications" className="font-normal">
            {tabLabel(t`Notifications`, overview.notifications?.length)}
          </TabsTrigger>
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
          <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
            <div className="flex min-w-0 flex-col gap-4">
              <section className="flex flex-col gap-4 rounded-lg border p-5">
                <h2 className="text-base font-semibold">{t`Usage this month`}</h2>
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
                        {value === undefined ? "–" : value.toLocaleString(language)}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              <section className="flex flex-col gap-3 rounded-lg border p-5">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-base font-semibold">{t`Peppol identifiers`}</h2>
                  <Button variant="link" className="font-normal text-foreground" onClick={() => setTab("identifiers")}>
                    {t`Manage identifiers`}
                  </Button>
                </div>
                {overview.identifiers === undefined ? (
                  <p className="text-sm text-muted-foreground">{t`Loading...`}</p>
                ) : overview.identifiers.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t`No identifiers`}</p>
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
              </section>

              <section className="flex flex-col gap-3 rounded-lg border p-5">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-base font-semibold">{t`Accepted document types`}</h2>
                  <Button variant="link" className="font-normal text-foreground" onClick={() => setTab("document-types")}>
                    {t`Edit`}
                  </Button>
                </div>
                {overview.documentTypes === undefined ? (
                  <p className="text-sm text-muted-foreground">{t`Loading...`}</p>
                ) : overview.documentTypes.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t`No document types`}</p>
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
                    {t`The company is not registered as a recipient, so others cannot send these document types to it yet.`}
                  </p>
                )}
              </section>

              {company.country === "FR" && (
                <CompanyFrenchReportingManager companyId={company.id} isVerified={currentCompany.isVerified} />
              )}
            </div>

            <aside className="flex min-w-0 flex-col gap-6">
              <DetailSection title={t`Company`}>
                <DetailList>
                  <DetailItem label={t`Legal name`}>{company.name}</DetailItem>
                  <DetailItem label={t`Address`}>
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
                  <DetailItem label={t`Receives on Peppol`}>{company.isSmpRecipient ? t`Yes` : t`No`}</DetailItem>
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
              </DetailSection>

              <DetailSection
                title={t`Integrations`}
                action={
                  <Button variant="link" className="text-xs font-normal text-foreground" onClick={() => setTab("integrations")}>
                    {t`Manage`}
                  </Button>
                }
              >
                {!integrationsAvailable ? (
                  <p className="text-sm text-muted-foreground">
                    {t`Connect external services to automate document processing and workflows.`}
                  </p>
                ) : overview.integrations === undefined ? (
                  <p className="text-sm text-muted-foreground">{t`Loading...`}</p>
                ) : overview.integrations.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t`No integrations configured`}</p>
                ) : (
                  <ul className="flex flex-col rounded-lg border">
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
              </DetailSection>

              <DetailSection
                title={t`Email notifications`}
                action={
                  <Button variant="link" className="text-xs font-normal text-foreground" onClick={() => setTab("notifications")}>
                    {t`Manage`}
                  </Button>
                }
              >
                {overview.notifications === undefined ? (
                  <p className="text-sm text-muted-foreground">{t`Loading...`}</p>
                ) : overview.notifications.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t`No notification emails configured`}</p>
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
              </DetailSection>

              <div>
                <ConfirmDialog
                  title={t`Delete Company`}
                  description={t`Are you sure you want to delete this company? This action cannot be undone.`}
                  confirmButtonText={t`Delete`}
                  onConfirm={handleDeleteCompany}
                  variant="destructive"
                  trigger={
                    <Button variant="link" className="font-normal text-destructive">
                      {t`Delete company`}
                    </Button>
                  }
                />
              </div>
            </aside>
          </div>
        )}

        {tab === "identifiers" && activeTeam && (
          <div className="max-w-3xl">
            <CompanyIdentifiersManager
              key={`${company.id}:${company.country}:${company.isSmpRecipient}`}
              teamId={activeTeam.id}
              companyId={company.id}
              isSmpRecipient={company.isSmpRecipient}
              publishedOnSmp={published}
            />
          </div>
        )}

        {tab === "document-types" && activeTeam && (
          <div className="max-w-3xl">
            <CompanyDocumentTypesManager teamId={activeTeam.id} companyId={company.id} />
          </div>
        )}

        {tab === "notifications" && activeTeam && (
          <div className="max-w-3xl">
            <CompanyNotificationsManager teamId={activeTeam.id} companyId={company.id} />
          </div>
        )}

        {tab === "integrations" && activeTeam && integrationsEntitlement !== null && (
          <div className="max-w-3xl">
            {integrationsAvailable ? (
              <CompanyIntegrationsManager teamId={activeTeam.id} companyId={company.id} />
            ) : (
              <Card>
                <CardHeader>
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 rounded-full bg-primary/10 p-2">
                      <Plug className="h-4 w-4 text-primary" />
                    </div>
                    <div className="flex-1">
                      <CardTitle>{t`Integrations`}</CardTitle>
                      <CardDescription>
                        {t`Connect external services to automate document processing and workflows.`}
                        {integrationsEntitlement.message && <> {t(integrationsEntitlement.message)}</>}
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    {BUILT_IN_INTEGRATIONS.length > 0 && (
                      <div className="text-sm">
                        <p className="mb-2 font-medium">{t`Available integrations:`}</p>
                        <ul className="space-y-1">
                          {BUILT_IN_INTEGRATIONS.map((integration) => (
                            <li key={integration.url} className="flex items-center gap-2 text-muted-foreground">
                              <Plug className="h-3 w-3" />
                              <span>{t(integration.name)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <div className="text-sm text-muted-foreground">
                      <p className="mb-2">{t`With integrations, you can:`}</p>
                      <ul className="ml-2 list-inside list-disc space-y-1">
                        <li>{t`Automatically sync documents with your accounting software`}</li>
                        <li>{t`Receive real-time notifications for incoming documents`}</li>
                        <li>{t`Streamline your document processing workflow`}</li>
                      </ul>
                    </div>
                    {integrationsEntitlement.actionUrl && (
                      <Button onClick={() => navigate(integrationsEntitlement.actionUrl!)} className="w-full">
                        {t`View Available Plans`}
                        <ArrowRight className="ml-2 h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        )}
      </div>
    </PageTemplate>
  );
}
