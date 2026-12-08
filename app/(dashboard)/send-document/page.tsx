import { PageTemplate } from "@core/components/page-template";
import { Tabs, TabsList, TabsTrigger } from "@core/components/ui/tabs";
import { useState } from "react";
import { DocumentForm, type ApiResponse } from "../../../components/send-document/document-form";
import { ApiPanel } from "../../../components/send-document/api-panel";
import { DocumentType } from "@peppol/utils/parsing/send-document";
import type { SendDocument } from "@peppol/utils/parsing/send-document";
import { rc } from "@recommand/lib/client";
import type { PreviewDocument as PreviewDocumentApi } from "@peppol/api/preview-document";
import { useEffect, useMemo } from "react";
import { useActiveTeam } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";

type Kind = "invoice" | "creditNote" | "selfBilling" | "xml";

function getFormType(documentType: string): "invoice" | "creditNote" | "xml" {
  switch (documentType) {
    case DocumentType.INVOICE:
    case DocumentType.SELF_BILLING_INVOICE:
      return "invoice";
    case DocumentType.CREDIT_NOTE:
    case DocumentType.SELF_BILLING_CREDIT_NOTE:
      return "creditNote";
    case DocumentType.XML:
      return "xml";
    default:
      return "invoice";
  }
}

function getKind(documentType: string): Kind {
  switch (documentType) {
    case DocumentType.CREDIT_NOTE:
      return "creditNote";
    case DocumentType.SELF_BILLING_INVOICE:
    case DocumentType.SELF_BILLING_CREDIT_NOTE:
      return "selfBilling";
    case DocumentType.XML:
      return "xml";
    default:
      return "invoice";
  }
}

function emptyForm(): Partial<SendDocument> {
  return {
    documentType: DocumentType.INVOICE,
    recipient: "",
    document: {
      invoiceNumber: "",
      lines: [],
    } as any,
  };
}

export default function SendDocumentPage() {
  const activeTeam = useActiveTeam();
  const { t } = useTranslation();
  const [documentType, setDocumentType] = useState<string>(
    DocumentType.INVOICE
  );
  const [formData, setFormData] = useState<Partial<SendDocument>>(emptyForm);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>("");
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [, setIsPreviewLoading] = useState(false);
  const [lastResponse, setLastResponse] = useState<ApiResponse | null>(null);

  const client = useMemo(() => rc<PreviewDocumentApi>("peppol"), []);

  // Start over when the team changes. This happens while rendering, not in an
  // effect: the form's own effects run before the page's and fill in the new
  // document's defaults, which a reset in an effect would then wipe.
  const [formTeamId, setFormTeamId] = useState(activeTeam?.id);
  if (formTeamId !== activeTeam?.id) {
    setFormTeamId(activeTeam?.id);
    setDocumentType(DocumentType.INVOICE);
    setSelectedCompanyId("");
    setFormData(emptyForm());
    setPreviewHtml(null);
    setIsPreviewLoading(false);
    setLastResponse(null);
  }

  const handleDocumentTypeChange = (value: string) => {
    setDocumentType(value);
    const newDocumentType =
      value as (typeof DocumentType)[keyof typeof DocumentType];

    setFormData((prev) => ({
      ...prev,
      documentType: newDocumentType,
      document:
        newDocumentType === DocumentType.XML
          ? ""
          : newDocumentType === DocumentType.CREDIT_NOTE ||
              newDocumentType === DocumentType.SELF_BILLING_CREDIT_NOTE
            ? ({ creditNoteNumber: "", lines: [] } as any)
            : ({ invoiceNumber: "", lines: [] } as any),
      doctypeId:
        newDocumentType === DocumentType.XML ? prev.doctypeId : undefined,
      processId:
        newDocumentType === DocumentType.XML ? prev.processId : undefined,
    }));
  };

  const kind = getKind(documentType);
  const handleKindChange = (next: Kind) => {
    if (next === kind) return;
    handleDocumentTypeChange(
      next === "creditNote"
        ? DocumentType.CREDIT_NOTE
        : next === "selfBilling"
          ? DocumentType.SELF_BILLING_INVOICE
          : next === "xml"
            ? DocumentType.XML
            : DocumentType.INVOICE
    );
  };

  useEffect(() => {
    if (!selectedCompanyId) {
      setPreviewHtml(null);
      setIsPreviewLoading(false);
      return;
    }

    if (
      formData.documentType === DocumentType.XML ||
      typeof formData.documentType !== "string"
    ) {
      setPreviewHtml(null);
      setIsPreviewLoading(false);
      return;
    }

    const canPreview = (() => {
      const recipient =
        typeof formData.recipient === "string" ? formData.recipient.trim() : "";
      if (!recipient) return false;
      const doc: any = formData.document;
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

      if (
        formData.documentType === DocumentType.INVOICE &&
        typeof doc?.invoiceNumber === "string" &&
        doc.invoiceNumber.trim() &&
        hasParty(doc?.buyer) &&
        hasLines
      ) {
        return true;
      }

      if (
        formData.documentType === DocumentType.CREDIT_NOTE &&
        typeof doc?.creditNoteNumber === "string" &&
        doc.creditNoteNumber.trim() &&
        hasParty(doc?.buyer) &&
        hasLines
      ) {
        return true;
      }

      if (
        formData.documentType === DocumentType.SELF_BILLING_INVOICE &&
        typeof doc?.invoiceNumber === "string" &&
        doc.invoiceNumber.trim() &&
        hasParty(doc?.seller) &&
        hasLines
      ) {
        return true;
      }

      if (
        formData.documentType === DocumentType.SELF_BILLING_CREDIT_NOTE &&
        typeof doc?.creditNoteNumber === "string" &&
        doc.creditNoteNumber.trim() &&
        hasParty(doc?.seller) &&
        hasLines
      ) {
        return true;
      }

      return false;
    })();

    if (!canPreview) {
      setPreviewHtml(null);
      setIsPreviewLoading(false);
      return;
    }

    const handle = window.setTimeout(async () => {
      try {
        setIsPreviewLoading(false);
        const response = await client[":companyId"]["previewDocument"][
          "render"
        ][":type"].$post({
          param: { companyId: selectedCompanyId, type: "html" },
          json: formData as SendDocument,
        });

        if (!response.ok) {
          setPreviewHtml(null);
          return;
        }

        const html = await response.text();
        setPreviewHtml(html);
      } catch {
        setPreviewHtml(null);
      } finally {
        setIsPreviewLoading(false);
      }
    }, 500);

    return () => {
      window.clearTimeout(handle);
    };
  }, [client, formData, selectedCompanyId]);

  return (
    <PageTemplate
      breadcrumbs={[
        { label: t`Documents`, href: "/documents" },
        { label: t`Send document` },
      ]}
      description={t`Fields map 1:1 to the API request.`}
      controls={
        <Tabs value={kind} onValueChange={(value) => handleKindChange(value as Kind)}>
          <TabsList>
            <TabsTrigger value="invoice">{t`Invoice`}</TabsTrigger>
            <TabsTrigger value="creditNote">{t`Credit note`}</TabsTrigger>
            <TabsTrigger value="selfBilling">{t`Self-billing`}</TabsTrigger>
            <TabsTrigger value="xml">{t`Raw XML`}</TabsTrigger>
          </TabsList>
        </Tabs>
      }
      mainClassName="flex flex-col pt-6 pb-0"
      asideClassName="w-[min(520px,44%)] border-l-0"
      aside={
        <ApiPanel
          formData={formData}
          companyId={selectedCompanyId}
          response={lastResponse}
          previewHtml={previewHtml}
          showPreview={kind !== "xml"}
        />
      }
    >
      <DocumentForm
        key={activeTeam?.id ?? "no-team"}
        type={getFormType(documentType)}
        formData={formData}
        onFormChange={setFormData}
        selectedCompanyId={selectedCompanyId}
        onCompanyChange={setSelectedCompanyId}
        onResponse={setLastResponse}
        header={
          kind === "selfBilling" && (
            <Tabs value={documentType} onValueChange={(value) => handleDocumentTypeChange(String(value))}>
              <TabsList>
                <TabsTrigger value={DocumentType.SELF_BILLING_INVOICE}>{t`Self-billing invoice`}</TabsTrigger>
                <TabsTrigger value={DocumentType.SELF_BILLING_CREDIT_NOTE}>{t`Self-billing credit note`}</TabsTrigger>
              </TabsList>
            </Tabs>
          )
        }
      />
    </PageTemplate>
  );
}
