import { RequirePermission } from "@core/components/no-access";
import { PageTemplate } from "@core/components/page-template";
import { rc } from "@recommand/lib/client";
import type { TransmittedDocuments } from "@peppol/api/documents";
import type { Labels } from "@peppol/api/labels";
import { useActiveTeam, usePermissionChecker } from "@core/hooks/user";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "@core/components/ui/sonner";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { ChevronRight, Copy, ExternalLink, Loader2 } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@core/components/ui/collapsible";
import { Button } from "@core/components/ui/button";
import { AsyncButton } from "@core/components/async-button";
import { ConfirmDialog } from "@core/components/confirm-dialog";
import { DateTime } from "@core/components/date-time";
import { fieldLabelClassName } from "@core/components/form-section";
import { Tabs, TabsList, TabsTrigger } from "@core/components/ui/tabs";
import { Alert, AlertDescription, AlertTitle } from "@core/components/ui/alert";
import { StatusPixel } from "@core/components/ui/status-pixel";
import { cn } from "@core/lib/utils";
import { DetailItem, DetailList, DetailSection } from "@core/components/detail-list";
import type {
  TransmittedDocument,
  TransmittedDocumentWithoutBody,
} from "@peppol/data/transmitted-documents";
import type { Label } from "@peppol/types/label";
import { SyntaxHighlighter } from "@peppol/components/send-document/syntax-highlighter";
import { ValidationDetailText, ValidationStatusCard } from "@peppol/components/validation-details";
import { DeliveryRecipients } from "@peppol/components/documents/delivery-recipients";
import type { ValidationResponse } from "@peppol/types/validation";
import { CsvAttachmentTable } from "@peppol/components/csv-attachment-table";
import type { MessageLevelResponse } from "@peppol/utils/parsing/message-level-response/schemas";
import { DocumentLabelPicker } from "@peppol/components/document-label-picker";
import { FrenchReportingStatusBadge } from "@peppol/components/french-reporting-status-badge";
import type { FrenchReportingStatusSummary } from "@peppol/data/fr-reporting-submissions";
import type { DeliveryStatus, DeliverySummary } from "@peppol/data/deliveries/model";
import { useTranslation } from "@core/hooks/use-translation";
import { getDocumentTypeLabel } from "@peppol/lib/client/document-type-labels";
import { shortenId } from "@core/lib/shorten-id";
import { getDocumentSummary } from "@peppol/lib/client/document-summary";
import { formatAmount } from "@core/lib/number-format";
import { buildDocumentTimeline } from "@peppol/components/documents/document-timeline";
import {
  DeliveryCheckingNote,
  DeliveryFailureCallout,
} from "@peppol/components/documents/delivery-failure-callout";
import { RetryDeliveryDialog } from "@peppol/components/documents/retry-delivery-dialog";
import { currentDeliveries } from "@peppol/data/deliveries/model";
import { DOCUMENTS_LIST_ID } from "@peppol/lib/client/documents-feed";
import { useInfiniteListStore } from "@core/lib/infinite-list-store";

const client = rc<TransmittedDocuments>("peppol");
const labelsClient = rc<Labels>("v1");

type DocumentWithLabels = TransmittedDocument & {
  labels?: Label[];
  reporting?: FrenchReportingStatusSummary | null;
  deliveries?: DeliverySummary[];
  deliveryStatus?: DeliveryStatus | null;
};

const VIEWS = ["preview", "json", "xml", "attachments"] as const;
type View = (typeof VIEWS)[number];

// The rendered document brings its own page colour around the sheet; without
// it, the surround of the preview follows the app's theme.
const TRANSPARENT_PAGE_STYLE = "<style>html,body{background:transparent!important}</style>";

function withTransparentPage(html: string) {
  return html.includes("</head>") ? html.replace("</head>", `${TRANSPARENT_PAGE_STYLE}</head>`) : TRANSPARENT_PAGE_STYLE + html;
}

type ParsedParty = { name?: string | null } | null | undefined;

function downloadBlob(blob: Blob, filename: string) {
  const url = window.URL.createObjectURL(blob);
  const link = window.document.createElement("a");
  link.href = url;
  link.download = filename;
  window.document.body.appendChild(link);
  link.click();
  window.document.body.removeChild(link);
  window.URL.revokeObjectURL(url);
}

export default function Page() {
  return (
    <RequirePermission permission="exchange.documents.read">
      <DocumentPage />
    </RequirePermission>
  );
}

function DocumentPage() {
  const { t, language } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const activeTeam = useActiveTeam();
  const hasPermission = usePermissionChecker();
  const canReadLabels = hasPermission("exchange.labels.read");
  const canMarkAsRead = hasPermission("exchange.documents.mark_as_read");
  const canDelete = hasPermission("exchange.documents.delete");
  const canRetry = hasPermission("exchange.documents.send");
  const canEditLabels = hasPermission("exchange.documents.write") && canReadLabels;
  const rawReturnHref = (location.state as { from?: unknown } | null)?.from;
  const hasReturnHref =
    typeof rawReturnHref === "string" &&
    (rawReturnHref === "/documents" || rawReturnHref.startsWith("/documents?"));
  const returnHref = hasReturnHref ? rawReturnHref : "/documents";
  const returnState = hasReturnHref ? { restoreInfiniteList: true } : undefined;

  const [doc, setDoc] = useState<DocumentWithLabels | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [relatedDocuments, setRelatedDocuments] = useState<TransmittedDocumentWithoutBody[]>([]);
  const [labels, setLabels] = useState<Label[]>([]);
  // Bumped after a retry, so the document is read again without the loading state.
  const [reloadCount, setReloadCount] = useState(0);
  const [retrying, setRetrying] = useState<DeliverySummary | null>(null);
  const [isRetryOpen, setIsRetryOpen] = useState(false);
  const startRetry = (delivery: DeliverySummary) => {
    setRetrying(delivery);
    setIsRetryOpen(true);
  };
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedView = searchParams.get("view") as View | null;
  const setView = (next: View) => {
    setSearchParams(
      (previous) => {
        const params = new URLSearchParams(previous);
        if (next === "preview") params.delete("view");
        else params.set("view", next);
        return params;
      },
      { replace: true }
    );
  };

  useEffect(() => {
    const fetchDocument = async () => {
      if (!id || !activeTeam?.id) return;

      try {
        if (reloadCount === 0) setIsLoading(true);
        const response = await client[":teamId"]["documents"][":documentId"].$get({
          param: { teamId: activeTeam.id, documentId: id },
        });
        const json = (await response.json()) as any;

        if (!json.success) {
          toast.error(stringifyActionFailure(json.errors));
          navigate("/documents");
          return;
        }
        const apiDoc = json.document as DocumentWithLabels & {
          createdAt: string;
          updatedAt: string;
          readAt: string | null;
        };

        setDoc({
          ...apiDoc,
          createdAt: new Date(apiDoc.createdAt),
          updatedAt: new Date(apiDoc.updatedAt),
          readAt: apiDoc.readAt ? new Date(apiDoc.readAt) : null,
        });
      } catch (error) {
        console.error("Error fetching document:", error);
        toast.error(t`Failed to load document`);
        navigate("/documents");
      } finally {
        setIsLoading(false);
      }
    };

    fetchDocument();
  }, [id, activeTeam?.id, navigate, reloadCount]);

  useEffect(() => {
    const fetchLabels = async () => {
      if (!activeTeam?.id || !canReadLabels) {
        setLabels([]);
        return;
      }

      try {
        const response = await labelsClient[":teamId"]["labels"].$get({
          param: { teamId: activeTeam.id },
        });
        const json = await response.json();

        if (!json.success || !Array.isArray(json.labels)) {
          throw new Error(t`Failed to load labels`);
        }

        setLabels(json.labels);
      } catch (error) {
        console.error("Failed to load labels:", error);
        toast.error(t`Failed to load labels`);
        setLabels([]);
      }
    };

    fetchLabels();
  }, [activeTeam?.id, canReadLabels]);

  useEffect(() => {
    if (!activeTeam?.id || !doc?.id) {
      setPreviewHtml(null);
      setIsPreviewLoading(false);
      return;
    }

    const fetchPreview = async () => {
      try {
        setIsPreviewLoading(true);
        const previewResponse = await client[":teamId"]["documents"][":documentId"]["render"][":type"].$get({
          param: { teamId: activeTeam.id, documentId: doc.id, type: "html" },
        });
        setPreviewHtml(previewResponse.ok ? await previewResponse.text() : null);
      } catch (error) {
        console.error("Failed to load rendered document HTML:", error);
        setPreviewHtml(null);
      } finally {
        setIsPreviewLoading(false);
      }
    };

    fetchPreview();
  }, [activeTeam?.id, doc?.id]);

  useEffect(() => {
    const fetchRelatedDocuments = async () => {
      if (!activeTeam?.id || doc?.type !== "messageLevelResponse") {
        setRelatedDocuments([]);
        return;
      }

      try {
        const response = await client[":teamId"]["documents"].$get({
          param: { teamId: activeTeam.id },
          query: { envelopeId: (doc.parsed as MessageLevelResponse).envelopeId },
        });
        const json = await response.json();

        if (json.success) {
          setRelatedDocuments(
            (json.documents || [])
              .filter((d: any) => d.id !== doc.id)
              .map((d: any) => ({
                ...d,
                createdAt: new Date(d.createdAt),
                updatedAt: new Date(d.updatedAt),
                readAt: d.readAt ? new Date(d.readAt) : null,
              })) as TransmittedDocumentWithoutBody[]
          );
        }
      } catch (error) {
        console.error("Failed to fetch related documents:", error);
        setRelatedDocuments([]);
      }
    };

    fetchRelatedDocuments();
  }, [activeTeam?.id, doc?.id, doc?.envelopeId]);

  // Throws when the document is not deleted, so the confirmation shows why.
  const handleDelete = async () => {
    if (!activeTeam?.id || !doc) return;
    const response = await client[":teamId"]["documents"][":documentId"]
      .$delete({ param: { teamId: activeTeam.id, documentId: doc.id } })
      .catch((error) => {
        console.error("Failed to delete document:", error);
        throw new Error(t`Failed to delete document`);
      });
    const json = await response.json();
    if (!json.success) {
      throw new Error(stringifyActionFailure(json.errors));
    }
    toast.success(t`Document deleted successfully`);
    useInfiniteListStore.getState().removeItem(DOCUMENTS_LIST_ID, doc.id);
    navigate(returnHref, { state: returnState });
  };

  const handleUpdateLabel = async (label: Label, isAssigned: boolean) => {
    if (!activeTeam?.id || !doc) return;

    const previousLabels = doc.labels || [];
    const nextLabels = isAssigned
      ? previousLabels.filter((assignedLabel) => assignedLabel.id !== label.id)
      : [...previousLabels, label];

    setDoc({
      ...doc,
      labels: nextLabels,
    });

    try {
      const labelRoute = client[":teamId"]["documents"][":documentId"]["labels"][":labelId"];
      const params = {
        param: { teamId: activeTeam.id, documentId: doc.id, labelId: label.id },
      };
      const response = isAssigned ? await labelRoute.$delete(params) : await labelRoute.$post(params);
      const json = await response.json();

      if (!json.success) {
        throw new Error(stringifyActionFailure(json.errors));
      }
      useInfiniteListStore.getState().patchItem<TransmittedDocumentWithoutBody>(
        DOCUMENTS_LIST_ID,
        doc.id,
        (entry) => ({ ...entry, labels: nextLabels })
      );
    } catch (error) {
      console.error("Failed to update document label:", error);
      setDoc((currentDoc) => (currentDoc ? { ...currentDoc, labels: previousLabels } : currentDoc));
      toast.error(isAssigned ? t`Failed to remove label` : t`Failed to assign label`);
    }
  };

  const handleToggleMarkAsRead = async () => {
    if (!activeTeam?.id || !doc) return;

    const previousReadAt = doc.readAt;
    const read = previousReadAt === null;
    const nextReadAt = read ? new Date() : null;

    setDoc({ ...doc, readAt: nextReadAt });

    try {
      const response = await client[":teamId"]["documents"][":documentId"]["markAsRead"].$post({
        param: { teamId: activeTeam.id, documentId: doc.id },
        json: { read },
      });
      const json = await response.json();

      if (!json.success) {
        throw new Error(stringifyActionFailure(json.errors));
      }

      useInfiniteListStore.getState().patchItem<TransmittedDocumentWithoutBody>(
        DOCUMENTS_LIST_ID,
        doc.id,
        (entry) => ({ ...entry, readAt: nextReadAt })
      );
      toast.success(read ? t`Document marked as read` : t`Document marked as unread`);
    } catch (error) {
      console.error("Failed to update document read status:", error);
      setDoc((currentDoc) => (currentDoc ? { ...currentDoc, readAt: previousReadAt } : currentDoc));
      toast.error(t`Failed to update document read status`);
    }
  };

  const handleDownloadPackage = async () => {
    if (!activeTeam?.id || !doc) return;

    try {
      const response = await client[":teamId"]["documents"][":documentId"]["downloadPackage"].$get({
        param: { teamId: activeTeam.id, documentId: doc.id },
        query: { generatePdf: "always" },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      downloadBlob(await response.blob(), `${doc.id}.zip`);
    } catch (error) {
      console.error("Failed to download document:", error);
      toast.error(t`Failed to download document`);
    }
  };

  const handleDownloadPdf = async () => {
    if (!activeTeam?.id || !doc) return;

    try {
      const response = await client[":teamId"]["documents"][":documentId"]["render"][":type"].$get({
        param: { teamId: activeTeam.id, documentId: doc.id, type: "pdf" },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      downloadBlob(await response.blob(), `${doc.id}.pdf`);
    } catch (error) {
      console.error("Failed to download PDF:", error);
      toast.error(t`Failed to download PDF`);
    }
  };

  if (isLoading || !doc) {
    return (
      <PageTemplate
        breadcrumbs={[
          { label: t`Documents`, href: returnHref, state: returnState },
          { label: isLoading ? t`Loading...` : t`Not found` },
        ]}
      >
        <div className="flex h-96 items-center justify-center">
          {isLoading ? (
            <Loader2 className="size-8 animate-spin text-muted-foreground" />
          ) : (
            <Button onClick={() => navigate("/documents")}>{t`Back to documents`}</Button>
          )}
        </div>
      </PageTemplate>
    );
  }

  const parsed: any = doc.parsed;
  const attachments: any[] = Array.isArray(parsed?.attachments) ? parsed.attachments : [];
  const summary = getDocumentSummary(doc);
  const outgoing = doc.direction === "outgoing";
  const typeLabel = getDocumentTypeLabel(t, doc.type);
  const number =
    summary.number ?? parsed?.selfBillingInvoiceNumber ?? parsed?.selfBillingCreditNoteNumber ?? null;
  const hasStructuredData = !!parsed && doc.type !== "unknown";
  const hasXml = Boolean(doc.xml);
  // A failure that a later retry to the same address replaced is history only.
  const current = currentDeliveries(doc.deliveries ?? []);
  const failures = current.filter((delivery) => delivery.status === "failed");
  const onlyDelivery = current.length === 1 ? current[0]! : null;
  const timeline = buildDocumentTimeline(doc, t);

  const isSelfBilling = doc.type === "selfBillingInvoice" || doc.type === "selfBillingCreditNote";
  const senderName = ((isSelfBilling ? parsed?.buyer : parsed?.seller) as ParsedParty)?.name;
  const receiverName = ((isSelfBilling ? parsed?.seller : parsed?.buyer) as ParsedParty)?.name;
  const subtitle = [
    `${outgoing ? t`Outgoing` : t`Incoming`} ${typeLabel.toLowerCase()}`,
    senderName && receiverName ? t`${senderName} to ${receiverName}` : null,
    summary.amount !== null ? formatAmount(summary.amount, summary.currency, language) : null,
  ]
    .filter(Boolean)
    .join(" · ");


  const evidence: { file: string; description: string; download?: () => void; copy?: string }[] = [
    {
      file: "document.json",
      description: t`metadata and parsed content`,
      download: () => {
        const { xml: _xml, ...metadata } = doc;
        downloadBlob(new Blob([JSON.stringify(metadata, null, 2)], { type: "application/json" }), "document.json");
      },
    },
  ];
  if (hasXml) {
    evidence.push({
      file: "document.xml",
      description: outgoing ? t`UBL as sent on the network` : t`UBL as received from the network`,
      download: () => downloadBlob(new Blob([doc.xml ?? ""], { type: "application/xml" }), "document.xml"),
    });
  }
  if (doc.receivedPeppolSignalMessage) {
    evidence.push({
      file: "as4-receipt.xml",
      description: t`signed signal message`,
      copy: doc.receivedPeppolSignalMessage,
      download: () =>
        downloadBlob(new Blob([doc.receivedPeppolSignalMessage ?? ""], { type: "application/xml" }), "as4-receipt.xml"),
    });
  }
  for (const attachment of attachments) {
    if (attachment.filename && attachment.embeddedDocument) {
      evidence.push({ file: attachment.filename, description: t`attachment` });
    }
  }

  const views: { value: View; label: string }[] = [
    { value: "preview", label: t`Preview` },
    ...(hasStructuredData ? [{ value: "json" as const, label: "JSON" }] : []),
    ...(hasXml ? [{ value: "xml" as const, label: "UBL XML" }] : []),
  ];
  // A view in the URL that this document does not have shows the preview.
  const view: View =
    requestedView && (views.some((item) => item.value === requestedView) || (requestedView === "attachments" && attachments.length > 0))
      ? requestedView
      : "preview";

  return (
    <PageTemplate
      breadcrumbs={[
        { label: t`Documents`, href: returnHref, state: returnState },
        { label: number ?? doc.id },
      ]}
      description={subtitle}
      controls={
        <>
          {canMarkAsRead && (
            <AsyncButton variant="outline" onClick={handleToggleMarkAsRead}>
              {doc.readAt ? t`Mark as unread` : t`Mark as read`}
            </AsyncButton>
          )}
          {canDelete && (
            <ConfirmDialog
              title={t`Delete document`}
              description={t`The document and its delivery history are removed from Recommand. This cannot be undone.`}
              confirmButtonText={t`Delete document`}
              onConfirm={handleDelete}
              trigger={<Button variant="destructive">{t`Delete`}</Button>}
            />
          )}
        </>
      }
      mainClassName="pt-6"
    >
      <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="flex min-w-0 flex-col gap-4">
          {failures.map((delivery) => (
            <DeliveryFailureCallout
              key={delivery.id}
              delivery={delivery}
              onRetry={canRetry && failures.length === 1 ? () => startRetry(delivery) : undefined}
            />
          ))}
          {onlyDelivery?.beingChecked && <DeliveryCheckingNote delivery={onlyDelivery} canRetry={canRetry} />}
          {retrying && canRetry && (
            <RetryDeliveryDialog
              document={doc}
              delivery={retrying}
              open={isRetryOpen}
              onOpenChange={setIsRetryOpen}
              onRetried={() => setReloadCount((count) => count + 1)}
            />
          )}

          {timeline.length > 0 && (
            <ol className="flex flex-col gap-4 rounded-lg border p-5 sm:flex-row sm:gap-1">
              {timeline.map((event, index) => (
                <li key={event.key} className="flex min-w-0 flex-1 gap-3 sm:flex-col sm:gap-2">
                  {/* Beside the label on a narrow screen, above it with the connector from sm. */}
                  <div className="flex h-5 shrink-0 items-center gap-2">
                    <StatusPixel {...event.pixel} size="lg" />
                    {index < timeline.length - 1 && (
                      <div className="hidden h-[1.5px] flex-1 bg-status-normal sm:block" />
                    )}
                  </div>
                  <div className="flex min-w-0 flex-col gap-0.5 pr-3">
                    <span className="text-sm font-semibold">{event.label}</span>
                    <DateTime value={event.at} format="eventTime" className="text-xs text-muted-foreground" />
                    {event.address && (
                      <span className="truncate font-mono text-xs text-muted-foreground" title={event.address}>
                        {event.address}
                      </span>
                    )}
                    {event.detail && (
                      <span
                        className={cn(
                          "truncate text-xs",
                          event.attention ? "text-warning-foreground" : "text-muted-foreground"
                        )}
                        title={event.detail}
                      >
                        {event.detail}
                      </span>
                    )}
                    {event.delivery && outgoing && canRetry && (
                      <button
                        type="button"
                        className="mt-0.5 self-start text-xs font-medium underline underline-offset-2 hover:text-muted-foreground disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline"
                        disabled={!event.delivery.retryable}
                        title={
                          event.delivery.retryable
                            ? undefined
                            : event.delivery.notRetryableReason === "retry_in_progress"
                              ? t`A later delivery to this address is still being checked`
                              : t`Still being checked`
                        }
                        onClick={() => startRetry(event.delivery!)}
                      >
                        {t`Retry`}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}

          {doc.validation && doc.validation.result === "invalid" && (
            <ValidationStatusCard validation={doc.validation as ValidationResponse} />
          )}

          {!hasStructuredData && (
            <Alert className="border-dashed">
              <AlertTitle>{t`Limited document details`}</AlertTitle>
              <AlertDescription>
                {hasXml
                  ? t`This document could not be fully parsed. Only technical metadata and raw XML are available.`
                  : t`This document could not be fully parsed. Only technical metadata is available.`}
              </AlertDescription>
            </Alert>
          )}

          <section className="flex flex-col gap-4 rounded-lg bg-muted px-5 pt-4 pb-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Tabs value={view === "attachments" ? null : view} onValueChange={(value) => setView(value as View)}>
                <TabsList>
                  {views.map((item) => (
                    <TabsTrigger key={item.value} value={item.value}>
                      {item.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
              <div className="flex items-center gap-4 text-sm">
                {attachments.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setView("attachments")}
                    className={cn("hover:text-foreground", view === "attachments" ? "text-foreground underline underline-offset-4" : "text-foreground/80")}
                  >
                    {t`Attachments ${attachments.length}`}
                  </button>
                )}
                {previewHtml && (
                  <AsyncButton variant="link" className="font-normal text-foreground/80 no-underline hover:text-foreground" onClick={handleDownloadPdf}>
                    {t`Download PDF`}
                  </AsyncButton>
                )}
              </div>
            </div>

            {view === "preview" && <DocumentPreview html={previewHtml} loading={isPreviewLoading} />}
            {view === "json" && <CodeView code={JSON.stringify(parsed, null, 2)} language="json" />}
            {view === "xml" && <CodeView code={doc.xml ?? ""} language="xml" />}
            {view === "attachments" && (
              <div className="flex flex-col gap-4">
                {attachments.map((attachment, index) => (
                  <AttachmentPreview key={attachment.id ?? `${attachment.filename}-${index}`} attachment={attachment} index={index} />
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="flex min-w-0 flex-col gap-6 xl:sticky xl:top-[calc(var(--spacing-topbar)+1.5rem)] xl:self-start">
          <DetailSection title={t`Details`}>
            <DetailList>
              <DetailItem label={t`Document ID`} mono>
                <button
                  type="button"
                  className="inline-flex max-w-full items-center gap-1.5 hover:text-muted-foreground"
                  onClick={() => {
                    navigator.clipboard.writeText(doc.id);
                    toast.success(t`Document ID copied to clipboard`);
                  }}
                  title={t`Copy document ID`}
                >
                  <span className="truncate">{doc.id}</span>
                  <Copy className="size-3.5 shrink-0 text-muted-foreground" />
                </button>
              </DetailItem>
              <DetailItem label={t`Type`}>{typeLabel}</DetailItem>
              <DetailItem label={t`Sender`} mono>
                {doc.senderId}
              </DetailItem>
              {!outgoing && (
                <DetailItem label={t`Recipient`} mono>
                  {doc.receiverId ?? "—"}
                </DetailItem>
              )}
              <DetailItem label={t`Validation`}>
                <ValidationDetailText validation={doc.validation as ValidationResponse | null} />
              </DetailItem>
              <DetailItem label={t`Created`}>
                <DateTime value={doc.createdAt} format="dateTime" />
              </DetailItem>
              {doc.readAt && (
                <DetailItem label={t`Read`}>
                  <DateTime value={doc.readAt} format="dateTime" />
                </DetailItem>
              )}
              {doc.peppolMessageId && (
                <DetailItem label={t`AS4 message ID`} mono>
                  {doc.peppolMessageId}
                </DetailItem>
              )}
              {doc.peppolConversationId && (
                <DetailItem label={t`Conversation ID`} mono>
                  {doc.peppolConversationId}
                </DetailItem>
              )}
              {doc.envelopeId && (
                <DetailItem label={t`Envelope ID`} mono>
                  {doc.envelopeId}
                </DetailItem>
              )}
              {doc.countryC1 && <DetailItem label={t`Country (C1)`}>{doc.countryC1}</DetailItem>}
              {doc.reporting && (
                <DetailItem label={t`Reporting`}>
                  <FrenchReportingStatusBadge reporting={doc.reporting} />
                </DetailItem>
              )}
            </DetailList>
          </DetailSection>

          {outgoing && (
            <DetailSection title={t`Delivered to`}>
              <DeliveryRecipients document={doc} />
            </DetailSection>
          )}

          <Collapsible>
            <CollapsibleTrigger className={cn("group flex w-full items-center gap-1.5 hover:text-foreground", fieldLabelClassName)}>
              <ChevronRight className="size-3.5 transition-transform group-data-[panel-open]:rotate-90" />
              {t`Technical details`}
            </CollapsibleTrigger>
            <CollapsibleContent>
              <dl className="flex flex-col gap-3 pt-3">
                <TechnicalDetail label={t`DocType ID`} value={doc.docTypeId} />
                <TechnicalDetail label={t`Process ID`} value={doc.processId} />
                <TechnicalDetail label={t`Company ID`} value={doc.companyId} />
              </dl>
            </CollapsibleContent>
          </Collapsible>

          {((doc.labels ?? []).length > 0 || canEditLabels) && (
            <DetailSection title={t`Labels`}>
              <div className="flex flex-wrap gap-1.5">
                {(doc.labels ?? []).map((label) => (
                  <span key={label.id} className="inline-flex items-center gap-1.5 rounded-sm bg-accent px-2 py-1 text-xs">
                    <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: label.colorHex }} />
                    {label.name}
                  </span>
                ))}
                {canEditLabels && (
                  <DocumentLabelPicker
                    labels={labels}
                    assignedLabels={doc.labels || []}
                    onAssign={(label) => handleUpdateLabel(label, false)}
                    onUnassign={(label) => handleUpdateLabel(label, true)}
                    showAssignedLabels
                    title={t`Document labels`}
                    emptyText={t`No labels available`}
                    align="start"
                    trigger={
                      <button
                        type="button"
                        className="rounded-sm border border-dashed border-input px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
                      >
                        {t`+ Label`}
                      </button>
                    }
                  />
                )}
              </div>
            </DetailSection>
          )}

          <DetailSection title={t`Transport evidence`}>
            <ul className="flex flex-col rounded-lg border">
              {evidence.map((item) => (
                <li key={item.file} className="flex items-center border-b last:border-b-0">
                  {item.download ? (
                    <button
                      type="button"
                      onClick={item.download}
                      className="flex min-w-0 flex-1 items-center justify-between gap-4 px-4 py-2 text-left hover:bg-accent"
                      title={t`Download ${item.file}`}
                    >
                      <EvidenceRow file={item.file} description={item.description} />
                    </button>
                  ) : (
                    <div className="flex min-w-0 flex-1 items-center justify-between gap-4 px-4 py-2">
                      <EvidenceRow file={item.file} description={item.description} />
                    </div>
                  )}
                  {item.copy && (
                    <button
                      type="button"
                      className="flex size-9 shrink-0 items-center justify-center border-l text-muted-foreground hover:bg-accent hover:text-foreground"
                      onClick={() => {
                        navigator.clipboard.writeText(item.copy ?? "");
                        toast.success(t`Copied to clipboard`);
                      }}
                      title={t`Copy ${item.file}`}
                    >
                      <span className="sr-only">{t`Copy ${item.file}`}</span>
                      <Copy className="size-3.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <div>
              <AsyncButton size="sm" onClick={handleDownloadPackage}>
                {t`Download evidence ZIP`}
              </AsyncButton>
            </div>
          </DetailSection>

          {relatedDocuments.length > 0 && (
            <DetailSection title={t`Related documents`}>
              <ul className="flex flex-col">
                {relatedDocuments.map((related) => {
                  const relatedNumber = getDocumentSummary(related).number ?? (related.parsed as any)?.id ?? null;
                  return (
                    <li key={related.id} className="flex items-center justify-between gap-4 py-1.5">
                      <div className="flex min-w-0 flex-col">
                        <Link
                          to={`/documents/${related.id}`}
                          className="truncate font-mono text-xs hover:underline"
                          title={relatedNumber ? undefined : related.id}
                        >
                          {relatedNumber ?? shortenId(related.id)}
                        </Link>
                        <span className="text-xs text-muted-foreground">
                          {getDocumentTypeLabel(t, related.type)} · {related.direction === "incoming" ? t`incoming` : t`outgoing`}
                        </span>
                      </div>
                      <DateTime
                        value={related.createdAt}
                        format="dateTime"
                        className="shrink-0 text-xs text-muted-foreground"
                      />
                    </li>
                  );
                })}
              </ul>
            </DetailSection>
          )}
        </aside>
      </div>
    </PageTemplate>
  );
}

/**
 * An identifier too long for one line of the details list, such as a Peppol
 * document type: the label above the whole value, which copies on click.
 */
function TechnicalDetail({ label, value }: { label: string; value: string | null | undefined }) {
  const { t } = useTranslation();
  if (!value) return null;
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd>
        <button
          type="button"
          className="inline-flex max-w-full items-start gap-1.5 text-left font-mono text-xs hover:text-muted-foreground"
          onClick={() => {
            navigator.clipboard.writeText(value);
            toast.success(t`Copied to clipboard`);
          }}
          title={t`Copy`}
        >
          <span className="min-w-0 break-all">{value}</span>
          <Copy className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </dd>
    </div>
  );
}

function EvidenceRow({ file, description }: { file: string; description: string }) {
  return (
    <>
      <span className="min-w-0 truncate font-mono text-xs">{file}</span>
      <span className="shrink-0 text-xs text-muted-foreground">{description}</span>
    </>
  );
}

/** The rendered document on a sheet, as tall as its content. */
function DocumentPreview({ html, loading }: { html: string | null; loading: boolean }) {
  const { t } = useTranslation();
  const [height, setHeight] = useState(800);

  if (loading) {
    return (
      <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" />
        {t`Loading preview...`}
      </div>
    );
  }
  if (!html) {
    return <p className="py-8 text-center text-sm text-muted-foreground">{t`No preview available for this document.`}</p>;
  }
  return (
    <div className="mx-auto w-full max-w-[52rem]">
      {/* The same colour scheme as the rendered page, so the browser keeps the frame transparent in dark mode. */}
      <iframe
        title={t`Document preview`}
        sandbox="allow-same-origin"
        srcDoc={withTransparentPage(html)}
        className="block w-full border-0 [color-scheme:light]"
        style={{ height }}
        onLoad={(event) => {
          const body = event.currentTarget.contentDocument?.documentElement;
          if (body) setHeight(body.scrollHeight);
        }}
      />
    </div>
  );
}

function CodeView({ code, language }: { code: string; language: string }) {
  const { t } = useTranslation();
  return (
    <div className="relative overflow-hidden rounded-md border bg-background">
      <Button
        variant="outline"
        size="sm"
        className="absolute top-3 right-3 z-10"
        onClick={() => {
          navigator.clipboard.writeText(code);
          toast.success(t`Copied to clipboard`);
        }}
      >
        <Copy />
        {t`Copy`}
      </Button>
      <div className="max-h-[48rem] overflow-auto">
        <SyntaxHighlighter code={code} language={language} className="min-w-full p-4 text-xs" />
      </div>
    </div>
  );
}

function AttachmentPreview({ attachment, index }: { attachment: any; index: number }) {
  const { t } = useTranslation();
  const hasEmbedded = !!attachment.embeddedDocument;
  const mimeType = (typeof attachment.mimeCode === "string" && attachment.mimeCode) || "application/octet-stream";
  const dataUrl = hasEmbedded ? `data:${mimeType};base64,${attachment.embeddedDocument}` : null;

  const isImage = mimeType.startsWith("image/");
  const isPdf = mimeType === "application/pdf";
  const isTextLike = mimeType.startsWith("text/");
  const isCsv =
    mimeType === "text/csv" ||
    (typeof attachment.filename === "string" && attachment.filename.toLowerCase().endsWith(".csv"));

  let decodedText: string | null = null;
  if (hasEmbedded && isTextLike) {
    try {
      decodedText = window.atob(attachment.embeddedDocument);
    } catch {
      decodedText = null;
    }
  }

  const title =
    attachment.filename ||
    attachment.description ||
    (attachment.url
      ? (() => {
          try {
            return new URL(attachment.url).hostname;
          } catch {
            return attachment.url;
          }
        })()
      : null) ||
    t`Attachment ${index + 1}`;

  return (
    <div className="flex flex-col gap-3 rounded-md border bg-background p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-mono text-xs">{title}</span>
          <span className="text-xs text-muted-foreground">
            {[attachment.description !== title ? attachment.description : null, hasEmbedded ? mimeType : null]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
        {dataUrl && (
          <a href={dataUrl} download={attachment.filename || undefined} className="text-sm text-primary underline">
            {t`Download attachment`}
          </a>
        )}
        {!hasEmbedded && attachment.url && (
          <a
            href={attachment.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-sm text-primary underline"
          >
            {t`Open link`}
            <ExternalLink className="size-3.5" />
          </a>
        )}
      </div>

      {isImage && dataUrl && (
        <img src={dataUrl} alt={attachment.filename || t`Image attachment`} className="mx-auto max-h-[800px] w-auto" />
      )}
      {isPdf && dataUrl && (
        <iframe title={attachment.filename || t`PDF attachment`} src={dataUrl} className="h-[800px] w-full border-0" />
      )}
      {isCsv && decodedText !== null && (
        <div className="max-h-[800px] overflow-auto">
          <CsvAttachmentTable csv={decodedText} />
        </div>
      )}
      {!isCsv && isTextLike && decodedText !== null && (
        <div className="max-h-[800px] overflow-auto">
          <SyntaxHighlighter code={decodedText} language="text" className="min-w-full p-4" />
        </div>
      )}
      {hasEmbedded && !isImage && !isPdf && !isCsv && (!isTextLike || decodedText === null) && (
        <p className="text-sm text-muted-foreground">{t`This attachment type cannot be previewed inline, but you can download it.`}</p>
      )}
      {!hasEmbedded && !attachment.url && (
        <p className="text-sm text-muted-foreground">
          {t`No embedded content or external reference available for this attachment.`}
        </p>
      )}
    </div>
  );
}
