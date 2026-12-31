import { RequirePermission } from "@core/components/no-access";
import { PageTemplate } from "@core/components/page-template";
import { Tabs, TabsList, TabsTrigger } from "@core/components/ui/tabs";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { DocumentForm, type ApiResponse } from "../../../components/send-document/document-form";
import { ApiPanel } from "../../../components/send-document/api-panel";
import { hasUserInput, toSendPayload } from "../../../components/send-document/document-updates";
import { DocumentType } from "@peppol/utils/parsing/send-document";
import type { SendDocument } from "@peppol/utils/parsing/send-document";
import { rc } from "@recommand/lib/client";
import type { PreviewDocument as PreviewDocumentApi } from "@peppol/api/preview-document";
import { useActiveTeam, usePermissionChecker } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import { useUnsavedChanges } from "@core/hooks/use-unsaved-changes";
import { useIsLargeScreen } from "@core/hooks/use-media-query";

const KINDS = {
  invoice: DocumentType.INVOICE,
  "credit-note": DocumentType.CREDIT_NOTE,
  "self-billing-invoice": DocumentType.SELF_BILLING_INVOICE,
  "self-billing-credit-note": DocumentType.SELF_BILLING_CREDIT_NOTE,
  xml: DocumentType.XML,
} as const;

type Kind = keyof typeof KINDS;

function parseKind(value: string | null): Kind {
  return value && Object.hasOwn(KINDS, value) ? (value as Kind) : "invoice";
}

function getFormType(kind: Kind): "invoice" | "creditNote" | "xml" {
  switch (kind) {
    case "credit-note":
    case "self-billing-credit-note":
      return "creditNote";
    case "xml":
      return "xml";
    default:
      return "invoice";
  }
}

function emptyForm(kind: Kind, recipient = "", xml = ""): Partial<SendDocument> {
  const documentType = KINDS[kind];
  return {
    documentType,
    recipient,
    document: (kind === "xml"
      ? xml
      : getFormType(kind) === "creditNote"
        ? { creditNoteNumber: "", lines: [] }
        : { invoiceNumber: "", lines: [] }) as any,
  };
}

export default function SendDocumentPage() {
  // Sending starts with choosing the company, so it takes seeing the companies too.
  return (
    <RequirePermission permission="exchange.documents.send">
      <RequirePermission permission="exchange.companies.read">
        <SendDocumentForm />
      </RequirePermission>
    </RequirePermission>
  );
}

function SendDocumentForm() {
  const activeTeam = useActiveTeam();
  const hasPermission = usePermissionChecker();
  const canReadDocuments = hasPermission("exchange.documents.read");
  const canGenerate = hasPermission("exchange.documents.generate");
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isLargeScreen = useIsLargeScreen();
  const [searchParams, setSearchParams] = useSearchParams();
  const kind = parseKind(searchParams.get("kind"));
  // A link can fill in the recipient, such as Network tools after a check.
  const linkedRecipient = searchParams.get("recipient") ?? "";
  // Network tools hands over a validated XML document in the navigation state, as it is too long for the URL.
  const location = useLocation();
  const linkedXml = (location.state as { xml?: unknown } | null)?.xml;
  const linkedDocument = kind === "xml" && typeof linkedXml === "string" ? linkedXml : "";
  const [formData, setFormData] = useState<Partial<SendDocument>>(() => emptyForm(kind, linkedRecipient, linkedDocument));
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>("");
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [lastResponse, setLastResponse] = useState<ApiResponse | null>(null);
  // Counts the documents sent from here, to start the form over after each.
  const [sentCount, setSentCount] = useState(0);

  const client = useMemo(() => rc<PreviewDocumentApi>("peppol"), []);

  // Start over when the team or the kind of document changes. This happens
  // while rendering, not in an effect: the form's own effects run before the
  // page's and fill in the new document's defaults, which a reset in an
  // effect would then wipe.
  const [formFor, setFormFor] = useState({ teamId: activeTeam?.id, kind });
  if (formFor.teamId !== activeTeam?.id || formFor.kind !== kind) {
    if (formFor.teamId !== activeTeam?.id) setSelectedCompanyId("");
    setFormFor({ teamId: activeTeam?.id, kind });
    setFormData(emptyForm(kind, linkedRecipient, linkedDocument));
    setPreviewHtml(null);
    setLastResponse(null);
  }

  const isSelfBilling = kind === "self-billing-invoice" || kind === "self-billing-credit-note";
  const isDirty = hasUserInput(formData, isSelfBilling ? "seller" : "buyer");
  const { guard, runUnguarded, prompt } = useUnsavedChanges(isDirty);

  const payload = useMemo(() => toSendPayload(formData), [formData]);

  const handleKindChange = (next: Kind) => {
    if (next === kind) return;
    guard(() =>
      setSearchParams(
        (params) => {
          const updated = new URLSearchParams(params);
          if (next === "invoice") updated.delete("kind");
          else updated.set("kind", next);
          return updated;
        },
        { replace: true }
      )
    );
  };

  useEffect(() => {
    if (!selectedCompanyId || kind === "xml" || !canGenerate) {
      setPreviewHtml(null);
      return;
    }

    const canPreview = (() => {
      const recipient =
        typeof payload.recipient === "string" ? payload.recipient : "";
      if (!recipient) return false;
      const doc: any = payload.document;
      const hasLines =
        Array.isArray(doc?.lines) &&
        doc.lines.length > 0 &&
        doc.lines.every(
          (l: any) =>
            typeof l?.name === "string" &&
            l.name.trim().length > 0 &&
            l?.quantity != null &&
            l?.netPriceAmount != null
        );
      const hasParty = (p: any) =>
        !!p &&
        typeof p.name === "string" &&
        p.name.trim() &&
        typeof p.street === "string" &&
        p.street.trim() &&
        typeof p.city === "string" &&
        p.city.trim() &&
        typeof p.postalZone === "string" &&
        p.postalZone.trim() &&
        typeof p.country === "string" &&
        p.country.trim().length === 2;
      const number =
        getFormType(kind) === "creditNote" ? doc?.creditNoteNumber : doc?.invoiceNumber;

      return (
        typeof number === "string" &&
        !!number.trim() &&
        hasParty(isSelfBilling ? doc?.seller : doc?.buyer) &&
        hasLines
      );
    })();

    if (!canPreview) {
      setPreviewHtml(null);
      return;
    }

    const handle = window.setTimeout(async () => {
      try {
        const response = await client[":companyId"]["previewDocument"][
          "render"
        ][":type"].$post({
          param: { companyId: selectedCompanyId, type: "html" },
          json: payload as SendDocument,
        });

        if (!response.ok) {
          setPreviewHtml(null);
          return;
        }

        setPreviewHtml(await response.text());
      } catch {
        setPreviewHtml(null);
      }
    }, 500);

    return () => {
      window.clearTimeout(handle);
    };
  }, [client, payload, selectedCompanyId, kind, isSelfBilling, canGenerate]);

  const apiPanel = (inline: boolean) => (
    <ApiPanel
      formData={payload}
      companyId={selectedCompanyId}
      response={lastResponse}
      previewHtml={previewHtml}
      previewSupported={kind !== "xml"}
      canPreview={canGenerate}
      inline={inline}
    />
  );

  return (
    <PageTemplate
      breadcrumbs={[
        { label: t`Documents`, href: canReadDocuments ? "/documents" : undefined },
        { label: t`Send document` },
      ]}
      description={t`Fields map 1:1 to the API request.`}
      controls={
        <Tabs value={kind} onValueChange={(value) => handleKindChange(value as Kind)}>
          <TabsList className="max-w-full justify-start overflow-x-auto [scrollbar-width:none]" aria-label={t`Kind of document`}>
            <TabsTrigger value="invoice">{t`Invoice`}</TabsTrigger>
            <TabsTrigger value="credit-note">{t`Credit note`}</TabsTrigger>
            <TabsTrigger value="self-billing-invoice">{t`Self-billing invoice`}</TabsTrigger>
            <TabsTrigger value="self-billing-credit-note">{t`Self-billing credit note`}</TabsTrigger>
            <TabsTrigger value="xml">{t`XML`}</TabsTrigger>
          </TabsList>
        </Tabs>
      }
      mainClassName="flex flex-col pt-6 pb-0"
      asideClassName="w-[clamp(400px,38%,880px)] border-l-0"
      aside={isLargeScreen ? apiPanel(false) : undefined}
    >
      <DocumentForm
        key={`${activeTeam?.id ?? "no-team"}-${kind}-${sentCount}`}
        type={getFormType(kind)}
        formData={formData}
        onFormChange={setFormData}
        selectedCompanyId={selectedCompanyId}
        onCompanyChange={setSelectedCompanyId}
        onResponse={setLastResponse}
        onSent={(documentId) => {
          // Who may not see the documents stays here, with an empty form for the next one.
          if (!canReadDocuments) {
            setFormData(emptyForm(kind));
            setPreviewHtml(null);
            setSentCount((count) => count + 1);
            return;
          }
          runUnguarded(() =>
            navigate(documentId ? `/documents?document=${documentId}` : "/documents")
          );
        }}
      />
      {!isLargeScreen && (
        <section
          aria-label={t`API request or preview`}
          className="mb-gutter h-[36rem] shrink-0 overflow-hidden rounded-lg"
        >
          {apiPanel(true)}
        </section>
      )}
      {prompt}
    </PageTemplate>
  );
}
