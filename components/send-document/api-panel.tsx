import { fieldLabelClassName } from "@core/components/form-section";
import { Button } from "@core/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@core/components/ui/dialog";
import { toast } from "@core/components/ui/sonner";
import { Tabs, TabsList, TabsTrigger } from "@core/components/ui/tabs";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";
import type { SendDocument } from "@peppol/utils/parsing/send-document";
import { Maximize2 } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import type { ApiResponse } from "./document-form";
import { DocumentSheet } from "./document-sheet";
import { SyntaxHighlighter } from "./syntax-highlighter";

type Mode = "request" | "preview";
/** The document as HTML, in the built-in layout or a custom one, or why the custom template can't be used. */
export type DocumentPreview = { html: string; isCustom: boolean } | { templateProblems: string[] };
type View = "json" | "curl" | "javascript" | "python";

interface ApiPanelProps {
  formData: Partial<SendDocument>;
  companyId: string;
  response: ApiResponse | null;
  /** The document rendered as the recipient would see it, when it can be. */
  preview?: DocumentPreview | null;
  /** Whether the document can be previewed; raw XML cannot. */
  previewSupported?: boolean;
  /** Whether the user may see a preview; without it there is only the request. */
  canPreview?: boolean;
  /** Set when the panel sits in the page's flow instead of beside the form. */
  inline?: boolean;
}

/**
 * Beside the form, in one of two modes. "API request": the request the form
 * adds up to, as JSON and as code to send it, and what the API answered to the
 * last send or validation, on a panel that is dark whatever the app's theme.
 * "Preview": the document as rendered, on a light panel.
 */
export function ApiPanel({
  formData,
  companyId,
  response,
  preview,
  previewSupported = true,
  canPreview = true,
  inline = false,
}: ApiPanelProps) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>("request");
  const [view, setView] = useState<View>("json");
  const path = `/api/v1/${companyId || "{companyId}"}/send`;
  const url = `${window.location.origin}${path}`;
  const body = JSON.stringify(formData, null, 2);

  const snippets: Record<View, { code: string; language: string }> = {
    json: { code: body, language: "json" },
    curl: {
      language: "bash",
      code: `curl -X POST '${url}' \\
  -u "$RECOMMAND_API_KEY:$RECOMMAND_API_SECRET" \\
  -H 'Content-Type: application/json' \\
  -d '${JSON.stringify(formData).replaceAll("'", "'\\''")}'`,
    },
    javascript: {
      language: "javascript",
      code: `const response = await fetch("${url}", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: "Basic " + btoa(\`\${API_KEY}:\${API_SECRET}\`),
  },
  body: JSON.stringify(${body.replaceAll("\n", "\n  ")}),
});

console.log(await response.json());`,
    },
    python: {
      language: "python",
      code: `import json
import requests

payload = json.loads(r"""
${body}
""")

response = requests.post(
    "${url}",
    auth=(API_KEY, API_SECRET),
    json=payload,
)
print(response.json())`,
    },
  };

  const views: { value: View; label: string }[] = [
    { value: "json", label: "JSON" },
    { value: "curl", label: "cURL" },
    { value: "javascript", label: "JavaScript" },
    { value: "python", label: "Python" },
  ];

  const modeSwitch = (
    <Tabs value={mode} onValueChange={(value) => setMode(value as Mode)}>
      <TabsList className="h-7! rounded-md bg-secondary" aria-label={t`API request or preview`}>
        <TabsTrigger value="request" className={modeTriggerClassName}>
          {t`API request`}
        </TabsTrigger>
        {canPreview && (
          <TabsTrigger value="preview" className={modeTriggerClassName}>
            {t`Preview`}
          </TabsTrigger>
        )}
      </TabsList>
    </Tabs>
  );

  if (mode === "preview" && canPreview) {
    return (
      <PreviewPanel
        modeSwitch={modeSwitch}
        preview={previewSupported ? (preview ?? null) : null}
        previewSupported={previewSupported}
        pdfAttached={!!formData.pdfGeneration?.enabled}
        inline={inline}
      />
    );
  }

  const current = snippets[view];

  return (
    <div className="dark flex h-full flex-col bg-background text-foreground">
      <div className="flex h-13 shrink-0 items-center border-b px-6">{modeSwitch}</div>
      <div className="flex h-11 shrink-0 items-center justify-between gap-4 border-b px-6">
        <Tabs value={view} onValueChange={(value) => setView(value as View)}>
          <TabsList variant="line" className="h-11 gap-5 border-b-0">
            {views.map((item) => (
              <TabsTrigger key={item.value} value={item.value} className="text-xs font-normal">
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            navigator.clipboard.writeText(current.code);
            toast.success(t`Copied to clipboard`);
          }}
        >
          {t`Copy`}
        </Button>
      </div>

      <div className="flex shrink-0 items-center gap-2 px-6 pt-4 pb-2">
        <span className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-xs font-medium">POST</span>
        <span className="truncate font-mono text-xs text-muted-foreground">{path}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-6 py-2">
        <SyntaxHighlighter code={current.code} language={current.language} theme="dark" />
      </div>

      <div className="shrink-0 border-t px-6 py-4">
        <div className="mb-2 flex items-center justify-between gap-4">
          <span className={fieldLabelClassName}>
            {t`Last response`}
          </span>
          {response && (
            <span className={cn("text-xs", response.status >= 400 ? "text-warning-foreground" : "text-muted-foreground")}>
              {response.status} · {response.durationMs} ms
            </span>
          )}
        </div>
        <pre className="max-h-32 overflow-auto font-mono text-xs whitespace-pre-wrap text-muted-foreground">
          {response ? summarize(response.body) : t`Send or validate the document to see the API's answer.`}
        </pre>
      </div>
    </div>
  );
}

// A compact segmented switch: caption-sized segments as wide as their label.
const modeTriggerClassName =
  "text-xs font-normal data-active:font-medium group-data-[variant=segmented]/tabs-list:flex-none group-data-[variant=segmented]/tabs-list:rounded-[calc(var(--radius-md)-2px)] group-data-[variant=segmented]/tabs-list:px-2.5 group-data-[variant=segmented]/tabs-list:data-active:shadow-xs";

/**
 * The document as rendered, on the panel's surface. On a narrow panel the
 * sheet gets small; "Full size" shows it at its own size, in a dialog that
 * ends where the sheet ends.
 */
function PreviewPanel({
  modeSwitch,
  preview,
  previewSupported,
  pdfAttached,
  inline,
}: {
  modeSwitch: ReactNode;
  preview: DocumentPreview | null;
  previewSupported: boolean;
  pdfAttached: boolean;
  inline: boolean;
}) {
  const { t } = useTranslation();
  const [fullSize, setFullSize] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const rendered = preview && "html" in preview ? preview : null;

  return (
    <div
      className={cn(
        "flex h-full flex-col bg-muted text-foreground",
        inline ? "rounded-[inherit] border" : "border-l"
      )}
    >
      <div className="flex h-13 shrink-0 items-center justify-between gap-3 border-b px-4 sm:px-6">
        {modeSwitch}
        <Button
          variant="outline"
          size="sm"
          className="h-6.5! gap-1.5 px-2 text-micro font-medium has-[>svg]:px-2"
          disabled={!rendered}
          onClick={() => setFullSize(true)}
        >
          <Maximize2 className="size-3" />
          {t`Full size`}
        </Button>
      </div>

      {rendered ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          <DocumentSheet html={rendered.html} title={t`Document preview`} />
        </div>
      ) : preview && "templateProblems" in preview ? (
        <div role="alert" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 pt-6 text-sm sm:px-6">
          <p>{t`The PDF can't be made with this template.`}</p>
          <ul className="flex list-disc flex-col gap-1 pl-4 break-words text-destructive">
            {preview.templateProblems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="min-h-0 flex-1 px-4 pt-6 text-sm text-muted-foreground sm:px-6">
          {previewSupported
            ? t`Fill in the company, recipient, and required invoice fields to see a preview.`
            : t`A preview is not available for raw XML.`}
        </p>
      )}

      {rendered && (
        <p className="shrink-0 border-t px-4 py-3 text-micro text-muted-foreground sm:px-6">
          {rendered.isCustom
            ? t`Your custom template, without page breaks. Updates as you type.`
            : pdfAttached
            ? t`Generated PDF, attached to the Peppol document. Updates as you type.`
            : t`The document as rendered; no PDF is attached. Updates as you type.`}
        </p>
      )}

      <Dialog open={fullSize && !!rendered} onOpenChange={setFullSize}>
        {/* Focus starts on the dialog, not in the document's frame, which would keep Escape to itself. */}
        <DialogContent
          ref={dialogRef}
          initialFocus={dialogRef}
          className="flex max-h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden bg-muted p-0 sm:max-w-4xl"
        >
          <DialogHeader className="shrink-0 border-b bg-background px-6 py-4 pr-14">
            <DialogTitle>{t`Document preview`}</DialogTitle>
          </DialogHeader>
          {rendered && (
            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
              <DocumentSheet html={rendered.html} title={t`Document preview`} />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The answer without the generated XML, which would fill the panel. */
function summarize(body: unknown) {
  if (body && typeof body === "object" && "xml" in body) {
    const { xml: _xml, ...rest } = body as Record<string, unknown>;
    return JSON.stringify({ ...rest, xml: "…" }, null, 2);
  }
  return JSON.stringify(body, null, 2);
}
