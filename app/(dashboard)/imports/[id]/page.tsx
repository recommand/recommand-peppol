import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Download, FileText, Loader2 } from "lucide-react";
import { ConfirmDialog } from "@core/components/confirm-dialog";
import { PageTemplate } from "@core/components/page-template";
import { DateTime } from "@core/components/date-time";
import { DetailItem, DetailList, DetailSection } from "@core/components/detail-list";
import { Section } from "@core/components/section";
import { Badge } from "@core/components/ui/badge";
import { Button } from "@core/components/ui/button";
import { StatusPixel } from "@core/components/ui/status-pixel";
import { toast } from "@core/components/ui/sonner";
import { useHasPermission } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import { InlineList, InlineListItem } from "@peppol/components/companies/inline-list";
import { ImportStatusLabel } from "@peppol/components/imports/import-status";
import {
  downloadImportFile,
  failureLabel,
  type Failure,
  type Import,
  type ImportResult,
  isImportFinished,
  type Page,
  v2Request,
} from "@peppol/lib/client/intake";
import { PEPPOL_PERMISSIONS } from "@peppol/lib/permission-ids";

const POLL_MS = 3000;

function FailureDetails({ failure }: { failure: Failure }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="text-sm font-medium">{failureLabel(t, failure.code)}</p>
      <p className="text-sm text-muted-foreground">{failure.message}</p>
      {failure.issues && failure.issues.length > 0 && (
        <ul className="list-disc ml-5 text-sm text-muted-foreground">
          {failure.issues.map((issue, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: issues have no identity of their own.
            <li key={index}>{issue.message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function ImportDetailPage() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const canDelete = useHasPermission(PEPPOL_PERMISSIONS.IMPORTS_WRITE);
  const [importRow, setImportRow] = useState<Import | null>(null);
  const [results, setResults] = useState<ImportResult[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [row, page] = await Promise.all([
        v2Request<Import>(`/imports/${id}`),
        v2Request<Page<ImportResult>>(`/imports/${id}/results?limit=100`),
      ]);
      setImportRow(row);
      setResults(page.data);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const finished = importRow ? isImportFinished(importRow.status) : true;
  useEffect(() => {
    if (finished) return;
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [finished, load]);

  const fileName = (fileId: string) => importRow?.files.find((file) => file.id === fileId)?.filename ?? fileId;

  const remove = async () => {
    try {
      await v2Request(`/imports/${id}`, { method: "DELETE" });
      toast.success(t`The import was deleted`);
      navigate("/imports");
    } catch (deleteError) {
      toast.error(t`The import could not be deleted: ${deleteError instanceof Error ? deleteError.message : String(deleteError)}`);
    }
  };

  const download = async (file: Import["files"][number]) => {
    try {
      await downloadImportFile(file);
    } catch (downloadError) {
      toast.error(t`The file could not be downloaded: ${downloadError instanceof Error ? downloadError.message : String(downloadError)}`);
    }
  };

  if (!importRow) {
    return (
      <PageTemplate breadcrumbs={[{ label: t`Imports`, href: "/imports" }, { label: id ?? "" }]}>
        <div className="flex items-center justify-center py-8">
          {error ? <p className="text-muted-foreground">{error}</p> : <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />}
        </div>
      </PageTemplate>
    );
  }

  const source = importRow.source;
  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Imports`, href: "/imports" }, { label: importRow.id }]}
      controls={
        canDelete &&
        finished && (
          <ConfirmDialog
            title={t`Delete import`}
            description={t`The import and its results are removed. The documents it produced stay.`}
            confirmButtonText={t`Delete`}
            onConfirm={remove}
            trigger={<Button variant="outline">{t`Delete`}</Button>}
          />
        )
      }
    >
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <Section
          title={t`Results`}
          description={
            finished
              ? t`Each result is one document, or the reason why no document was made.`
              : t`The files are being processed. Results appear here as they are ready.`
          }
          className="self-start"
        >
          {results.length === 0 && !importRow.error ? (
            <p className="text-sm text-muted-foreground">
              {finished ? t`No business document was found in the files.` : t`No results yet.`}
            </p>
          ) : (
            <InlineList>
              {importRow.error && (
                <InlineListItem className="items-start justify-start gap-3">
                  <StatusPixel tone="attention" className="mt-1.5" />
                  <FailureDetails failure={importRow.error} />
                </InlineListItem>
              )}
              {results.map((result) => (
                <InlineListItem key={result.id} className="items-start justify-start gap-3">
                  <StatusPixel tone={result.documentId ? "positive" : "attention"} className="mt-1.5" />
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    {result.documentId ? (
                      <Link to={`/documents/${result.documentId}`} className="text-sm font-medium hover:underline">
                        {t`View document`}
                      </Link>
                    ) : (
                      result.error && <FailureDetails failure={result.error} />
                    )}
                    <div className="flex flex-wrap gap-1">
                      {result.locations.map((location) => (
                        <Badge key={`${location.fileId}-${location.range?.from ?? 0}`} variant="outline">
                          <FileText />
                          {fileName(location.fileId)}
                          {location.range &&
                            `, ${location.range.from === location.range.to ? t`page ${location.range.from}` : t`pages ${location.range.from}–${location.range.to}`}`}
                          {location.role === "supporting" && ` (${t`supporting`})`}
                        </Badge>
                      ))}
                    </div>
                  </div>
                </InlineListItem>
              ))}
            </InlineList>
          )}
        </Section>

        <aside className="flex min-w-0 flex-col gap-6">
          <DetailSection title={t`Details`}>
            <DetailList>
              <DetailItem label={t`Status`}>
                <ImportStatusLabel status={importRow.status} />
              </DetailItem>
              <DetailItem label={t`Direction`}>
                {importRow.direction === "outgoing" ? t`Outgoing` : t`Incoming`}
              </DetailItem>
              <DetailItem label={t`Received`}>
                <DateTime value={importRow.createdAt} format="dateTime" />
              </DetailItem>
              <DetailItem label={t`Source`}>{source.channel === "email" ? t`Email` : t`Upload`}</DetailItem>
              {source.channel === "email" && (
                <>
                  <DetailItem label={t`From`}>{source.from ?? "—"}</DetailItem>
                  <DetailItem label={t`To`}>{source.to}</DetailItem>
                  <DetailItem label={t`Subject`}>{source.subject ?? "—"}</DetailItem>
                </>
              )}
              <DetailItem label={t`Documents`}>{importRow.resultCounts.documents}</DetailItem>
              <DetailItem label={t`Failed`}>{importRow.resultCounts.failed}</DetailItem>
            </DetailList>
          </DetailSection>

          <DetailSection title={t`Files`}>
            <ul className="flex flex-col gap-1">
              {importRow.files.map((file) => (
                <li key={file.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="truncate" title={file.filename}>
                    {file.filename}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t`Download`}
                    title={t`Download`}
                    onClick={() => download(file)}
                  >
                    <Download />
                  </Button>
                </li>
              ))}
            </ul>
          </DetailSection>
        </aside>
      </div>
    </PageTemplate>
  );
}
