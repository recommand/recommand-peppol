import { fieldLabelClassName } from "@core/components/form-section";
import { Button } from "@core/components/ui/button";
import { toast } from "@core/components/ui/sonner";
import { Tabs, TabsList, TabsTrigger } from "@core/components/ui/tabs";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";
import type { SendDocument } from "@peppol/utils/parsing/send-document";
import { useState } from "react";
import type { ApiResponse } from "./document-form";
import { SyntaxHighlighter } from "./syntax-highlighter";

type View = "json" | "curl" | "javascript" | "python" | "preview";

interface ApiPanelProps {
  formData: Partial<SendDocument>;
  companyId: string;
  response: ApiResponse | null;
  /** The document rendered as the recipient would see it, when it can be. */
  previewHtml?: string | null;
  /** Whether the document can be previewed; raw XML cannot. */
  previewSupported?: boolean;
}

/**
 * The API request the form adds up to, as JSON and as code to send it, beside
 * the form; under it, what the API answered to the last send or validation.
 * The panel is always dark, whatever the app's theme.
 */
export function ApiPanel({
  formData,
  companyId,
  response,
  previewHtml,
  previewSupported = true,
}: ApiPanelProps) {
  const { t } = useTranslation();
  const [view, setView] = useState<View>("json");
  const path = `/api/v1/${companyId || "{companyId}"}/send`;
  const url = `${window.location.origin}${path}`;
  const body = JSON.stringify(formData, null, 2);

  const snippets: Record<Exclude<View, "preview">, { code: string; language: string }> = {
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
    { value: "preview", label: t`Preview` },
  ];

  const current = view === "preview" ? null : snippets[view];

  return (
    <div className="dark flex h-full flex-col bg-background text-foreground">
      <div className="flex h-13 shrink-0 items-center justify-between gap-4 border-b px-6">
        <Tabs value={view} onValueChange={(value) => setView(value as View)}>
          <TabsList variant="line" className="h-13 gap-5 border-b-0">
            {views.map((item) => (
              <TabsTrigger key={item.value} value={item.value} className="text-xs font-normal">
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {current && (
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
        )}
      </div>

      {current ? (
        <>
          <div className="flex shrink-0 items-center gap-2 px-6 pt-4 pb-2">
            <span className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-xs font-medium">POST</span>
            <span className="truncate font-mono text-xs text-muted-foreground">{path}</span>
          </div>
          <div className="min-h-0 flex-1 overflow-auto px-6 py-2">
            <SyntaxHighlighter code={current.code} language={current.language} theme="dark" />
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden p-4">
          {!previewSupported ? (
            <p className="px-2 text-sm text-muted-foreground">
              {t`A preview is not available for raw XML.`}
            </p>
          ) : previewHtml ? (
            <iframe
              title={t`Document preview`}
              srcDoc={previewHtml}
              className="h-full w-full rounded-md border-0 bg-white"
            />
          ) : (
            <p className="px-2 text-sm text-muted-foreground">
              {t`Fill in the company, recipient, and required invoice fields to see a preview.`}
            </p>
          )}
        </div>
      )}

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

/** The answer without the generated XML, which would fill the panel. */
function summarize(body: unknown) {
  if (body && typeof body === "object" && "xml" in body) {
    const { xml: _xml, ...rest } = body as Record<string, unknown>;
    return JSON.stringify({ ...rest, xml: "…" }, null, 2);
  }
  return JSON.stringify(body, null, 2);
}
