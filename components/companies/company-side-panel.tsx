import { usePermissionChecker } from "@core/hooks/user";
import { DetailItem, DetailList, DetailSection } from "@core/components/detail-list";
import { SidePanel } from "@core/components/side-panel";
import { ButtonLink } from "@core/components/ui/button";
import { formatNumber } from "@core/lib/number-format";
import { StatusLabel } from "@core/components/ui/status-pixel";
import { toast } from "@core/components/ui/sonner";
import { useTranslation } from "@core/hooks/use-translation";
import type { Company } from "@peppol/types/company";
import { Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  type CompanyDocumentTypeSummary,
  type CompanyIdentifierSummary,
  type CompanyNotificationSummary,
  type DocumentCounts,
  getCompanyDocumentCounts,
  getCompanyDocumentTypes,
  getCompanyIdentifiers,
  getCompanyNotifications,
  getCompanyWebhookCount,
  identifierKind,
  last30DaysStart,
  useReceivingCapabilities,
} from "./company-data";
import {
  CompanyPeppolStatusLabel,
  type TeamVerificationSettings,
  getCompanyPeppolStatus,
  getCompanyVerificationState,
  isPublishedOnSmp,
  useCompanyModeLabel,
} from "./peppol-status";
import { VerificationCallout } from "./verification-callout";

type PanelData = {
  identifiers?: CompanyIdentifierSummary[];
  documentTypes?: CompanyDocumentTypeSummary[];
  notifications?: CompanyNotificationSummary[];
  webhookCount?: number;
  counts?: DocumentCounts;
};

/** The selected company in the companies list: its status, identifiers, document types, settings and recent use. */
export function CompanySidePanel({
  teamId,
  company,
  settings,
  onClose,
}: {
  teamId: string;
  company: Company;
  settings: TeamVerificationSettings;
  onClose: () => void;
}) {
  const { t, language } = useTranslation();
  const modeLabel = useCompanyModeLabel();
  const capabilities = useReceivingCapabilities();
  const [data, setData] = useState<PanelData>({});
  const hasPermission = usePermissionChecker();
  const canReadDocuments = hasPermission("exchange.documents.read");
  const canReadIdentifiers = hasPermission("exchange.identifiers.read");
  const canReadDocumentTypes = hasPermission("exchange.document_types.read");
  const canReadNotifications = hasPermission("exchange.notification_email_addresses.read");
  const canReadWebhooks = hasPermission("exchange.webhooks.read");

  useEffect(() => {
    let cancelled = false;
    setData({});
    const set = <K extends keyof PanelData>(key: K) => (value: PanelData[K]) => {
      if (!cancelled) setData((prev) => ({ ...prev, [key]: value }));
    };
    if (canReadIdentifiers) {
      getCompanyIdentifiers(teamId, company.id).then(set("identifiers")).catch(() => set("identifiers")([]));
    }
    if (canReadDocumentTypes) {
      getCompanyDocumentTypes(teamId, company.id).then(set("documentTypes")).catch(() => set("documentTypes")([]));
    }
    if (canReadNotifications) {
      getCompanyNotifications(teamId, company.id).then(set("notifications")).catch(() => set("notifications")([]));
    }
    if (canReadWebhooks) {
      getCompanyWebhookCount(teamId, company.id).then(set("webhookCount")).catch(() => undefined);
    }
    if (canReadDocuments) {
      getCompanyDocumentCounts(teamId, company.id, last30DaysStart()).then(set("counts")).catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [
    teamId,
    company.id,
    canReadDocuments,
    canReadIdentifiers,
    canReadDocumentTypes,
    canReadNotifications,
    canReadWebhooks,
  ]);

  const status = getCompanyPeppolStatus(company, settings);
  const verification = getCompanyVerificationState(company, settings);
  const published = isPublishedOnSmp(company, settings);
  const notifications = data.notifications ?? [];
  // Who gets mail about each direction: one address by name, more as a count.
  const recipients = (direction: "notifyIncoming" | "notifyOutgoing") => {
    const addresses = notifications.filter((notification) => notification[direction]);
    if (addresses.length === 0) return null;
    return addresses.length === 1 ? addresses[0].email : t`${addresses.length} addresses`;
  };
  const incomingRecipients = recipients("notifyIncoming");
  const outgoingRecipients = recipients("notifyOutgoing");
  const subtitle = [company.vatNumber ?? company.enterpriseNumber, `${company.address}, ${company.postalCode} ${company.city}`]
    .filter(Boolean)
    .join(" · ");

  return (
    <SidePanel
      eyebrow={<CompanyPeppolStatusLabel status={status} />}
      title={company.name}
      subtitle={subtitle}
      onClose={onClose}
      footer={
        <>
          <ButtonLink size="sm" render={<Link to={`/companies/${company.id}`} />}>
            {t`Open company`}
          </ButtonLink>
          {canReadDocuments && (
            <ButtonLink variant="outline" size="sm" render={<Link to={`/documents?company=${encodeURIComponent(company.id)}`} />}>
              {t`View documents`}
            </ButtonLink>
          )}
        </>
      }
    >
      {verification.required && (
        <VerificationCallout teamId={teamId} company={company} enforced={verification.enforced} />
      )}

      {canReadIdentifiers && (
        <DetailSection title={t`Peppol identifiers`}>
          {data.identifiers === undefined ? (
            <p className="text-sm text-muted-foreground">{t`Loading...`}</p>
          ) : data.identifiers.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t`No Peppol identifiers yet.`}</p>
          ) : (
            <ul className="flex flex-col rounded-lg border">
              {data.identifiers.map((identifier) => (
                <li key={identifier.id} className="flex items-center justify-between gap-3 border-b px-4 py-3 last:border-b-0">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate font-mono text-xs">
                      {identifier.scheme}:{identifier.identifier}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      <IdentifierKindLabel company={company} identifier={identifier} />
                    </span>
                  </div>
                  {company.isSmpRecipient &&
                    (published ? (
                      <StatusLabel shape="filled" tone="normal" className="shrink-0 font-normal text-foreground/80">
                        {t`In SMP`}
                      </StatusLabel>
                    ) : (
                      <StatusLabel shape="half" tone="normal" className="shrink-0 font-normal text-foreground/80">
                        {t`SMP pending`}
                      </StatusLabel>
                    ))}
                </li>
              ))}
            </ul>
          )}
        </DetailSection>
      )}

      {company.isSmpRecipient && canReadDocumentTypes && (
        <DetailSection title={t`Accepts`}>
          <div className="flex flex-wrap gap-1.5">
            {(data.documentTypes ?? []).map((documentType) => {
              const capability = capabilities.find(
                (candidate) => candidate.docTypeId === documentType.docTypeId && candidate.processId === documentType.processId
              );
              return (
                <span
                  key={documentType.id}
                  className="max-w-full truncate rounded-sm bg-accent px-2 py-1 text-xs"
                  title={documentType.docTypeId}
                >
                  {capability ? t(capability.translatableTitle) : documentType.docTypeId}
                </span>
              );
            })}
            {hasPermission("exchange.document_types.write") && (
              <Link
                to={`/companies/${company.id}?tab=document-types`}
                className="rounded-sm border border-dashed border-input px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
              >
                {t`+ Add`}
              </Link>
            )}
          </div>
        </DetailSection>
      )}

      <DetailSection title={t`Settings`}>
        <DetailList>
          <DetailItem label={t`Sending and receiving`}>{modeLabel(company)}</DetailItem>
          {canReadNotifications && (
            <DetailItem label={t`Email notifications`}>
              {data.notifications === undefined ? (
                "…"
              ) : !incomingRecipients && !outgoingRecipients ? (
                t`None`
              ) : (
                <span className="flex min-w-0 flex-col">
                  {incomingRecipients && <span className="truncate">{t`Incoming: ${incomingRecipients}`}</span>}
                  {outgoingRecipients && <span className="truncate">{t`Outgoing: ${outgoingRecipients}`}</span>}
                </span>
              )}
            </DetailItem>
          )}
          {canReadWebhooks && (
            <DetailItem label={t`Webhooks`}>
              {data.webhookCount === undefined
                ? "…"
                : data.webhookCount === 1
                  ? t`1 endpoint`
                  : t`${data.webhookCount} endpoints`}
            </DetailItem>
          )}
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

      {canReadDocuments && (
        <DetailSection title={t`Last 30 days`}>
          <div className="flex gap-6">
            {(
              [
                [t`sent`, data.counts?.sent],
                [t`received`, data.counts?.received],
                [t`failed`, data.counts?.failed],
              ] as const
            ).map(([label, value]) => (
              // Every block is as wide as four digits and a thousands separator
              // in the figure's size, so the three line up whatever their values.
              <div key={label} className="flex w-[5.5ch] shrink-0 flex-col gap-0.5 text-3xl">
                <span className="font-semibold tracking-tight tabular-nums">
                  {value === undefined ? "–" : formatNumber(value, language)}
                </span>
                <span className="text-xs text-muted-foreground">{label}</span>
              </div>
            ))}
          </div>
        </DetailSection>
      )}
    </SidePanel>
  );
}

export function IdentifierKindLabel({
  company,
  identifier,
  withScheme,
}: {
  company: Pick<Company, "enterpriseNumber" | "vatNumber">;
  identifier: CompanyIdentifierSummary;
  withScheme?: boolean;
}) {
  const { t } = useTranslation();
  const kind = identifierKind(company, identifier);
  const label = kind === "vat" ? t`VAT number` : kind === "enterprise" ? t`Enterprise number` : t`Additional identifier`;
  return <>{withScheme ? t`${label} · scheme ${identifier.scheme}` : label}</>;
}
