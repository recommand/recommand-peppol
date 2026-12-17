import { Button } from "@core/components/ui/button";
import { toast } from "@core/components/ui/sonner";
import { StatusLabel, StatusPixel } from "@core/components/ui/status-pixel";
import { useTranslation } from "@core/hooks/use-translation";
import { useActiveTeam } from "@core/hooks/user";
import type { ValidateXml as ValidateXmlApi } from "@peppol/api/validate-xml";
import { rc } from "@recommand/lib/client";
import { useMemo, useRef, useState, type ChangeEvent } from "react";
import { useNavigate } from "react-router-dom";
import { TEAM_HEADER } from "./check-recipient";
import { XmlEditor, type XmlEditorHandle } from "./xml-editor";
import { xmlLineFinder } from "./xml-lines";

const client = rc<ValidateXmlApi>("peppol");

/** The largest file the page loads, as on Send document. */
const MAX_XML_BYTES = 5 * 1024 * 1024;

const NO_LINES: ReadonlySet<number> = new Set();

type Finding = {
  ruleCode?: string | null;
  errorMessage: string;
  errorLevel: string;
  fieldName?: string | null;
  source?: string;
};

/** The `POST /validate-xml` response, as the page reads it. */
type ValidateXmlResponse = {
  success: boolean;
  validation?: { result: "valid" | "invalid" | "not_supported" | "error"; errors: Finding[] };
  documentFormat?: { key: string; name: string; docTypeId: string } | null;
  validationProfile?: string | null;
};

type Validation =
  | { state: "idle" }
  | { state: "validating" }
  | { state: "done"; xml: string; response: ValidateXmlResponse }
  | { state: "failed" };

/** Findings the validation treats as errors; anything else is a warning that does not make the document invalid. */
function isError(finding: Finding) {
  const level = finding.errorLevel.toLowerCase();
  return level === "error" || level === "fatal_error" || level === "fatal";
}

function severityLabel(finding: Finding) {
  const level = finding.errorLevel.toLowerCase();
  if (level === "fatal_error" || level === "fatal") return "FATAL";
  if (level === "warning") return "WARNING";
  return level.toUpperCase();
}

/** The Peppol address of the buyer, from the invoice's customer party, so Send document can fill it in. */
function buyerAddress(xml: string): string | null {
  const party = xml.match(/<(?:[\w-]+:)?AccountingCustomerParty\b[\s\S]*?<\/(?:[\w-]+:)?AccountingCustomerParty>/)?.[0];
  const endpoint = party?.match(/<(?:[\w-]+:)?EndpointID\b[^>]*schemeID="(\d{4})"[^>]*>\s*([^<\s]+)\s*</);
  return endpoint ? `${endpoint[1]}:${endpoint[2]}` : null;
}

function formatSize(bytes: number) {
  return bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`;
}

/**
 * Validate XML: runs an uploaded or pasted document through the validation sending
 * applies, without sending or storing it, and shows the findings on its lines.
 */
export function ValidateXml() {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  const navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  const editor = useRef<XmlEditorHandle>(null);
  const [xml, setXml] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [validation, setValidation] = useState<Validation>({ state: "idle" });
  const [focusedLine, setFocusedLine] = useState<number | null>(null);

  const validatedXml = validation.state === "done" ? validation.xml : null;
  const findings = validation.state === "done" ? (validation.response.validation?.errors ?? []) : [];
  const lineOf = useMemo(() => xmlLineFinder(validatedXml ?? ""), [validatedXml]);
  const findingLines = useMemo(
    () => new Set(findings.map((finding) => lineOf(finding.fieldName)).filter((line): line is number => line !== null)),
    [findings, lineOf],
  );
  // The findings stay listed while the document is edited, but they mark lines only as long as they still match it.
  const markedLines = xml === validatedXml ? findingLines : NO_LINES;

  const changeXml = (value: string) => {
    setXml(value);
    if (!value) {
      setFileName(null);
      if (validation.state !== "validating") setValidation({ state: "idle" });
    }
    setFocusedLine(null);
  };

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_XML_BYTES) {
      toast.error(t`XML file is too large (max 5MB)`);
      return;
    }
    changeXml(await file.text());
    setFileName(file.name);
  };

  const validate = async () => {
    const teamId = activeTeam?.id;
    if (!teamId || !xml.trim()) return;
    const document = xml;
    setValidation({ state: "validating" });
    try {
      const response = await client["validate-xml"].$post({ json: { xml: document } }, { headers: { [TEAM_HEADER]: teamId } });
      const json = (await response.json()) as ValidateXmlResponse;
      setValidation(json.success ? { state: "done", xml: document, response: json } : { state: "failed" });
    } catch {
      setValidation({ state: "failed" });
    }
  };

  const copyReport = (response: ValidateXmlResponse) => {
    navigator.clipboard
      .writeText(JSON.stringify(response, null, 2))
      .then(() => toast.success(t`Report copied as JSON`))
      .catch(() => toast.error(t`Could not copy the report`));
  };

  const openInSendDocument = (document: string) => {
    const recipient = buyerAddress(document);
    const params = new URLSearchParams({ kind: "xml", ...(recipient ? { recipient } : {}) });
    navigate(`/send-document?${params}`, { state: { xml: document } });
  };

  return (
    <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="truncate font-mono text-[11px] tracking-wide uppercase text-muted-foreground">
            {xml ? [fileName, formatSize(new Blob([xml]).size)].filter(Boolean).join(" · ") : t`No document yet`}
          </span>
          <div className="flex gap-2">
            <input ref={fileInput} type="file" accept=".xml,application/xml,text/xml" className="hidden" onChange={upload} />
            <Button variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
              {t`Upload file`}
            </Button>
          </div>
        </div>

        <XmlEditor
          ref={editor}
          value={xml}
          onValueChange={changeXml}
          label={t`XML document`}
          placeholder={t`Paste XML or upload a file.`}
          flaggedLines={markedLines}
          focusedLine={xml === validatedXml ? focusedLine : null}
        />

        <div className="flex flex-col items-start gap-2">
          <Button onClick={validate} disabled={!xml.trim() || validation.state === "validating" || !activeTeam}>
            {validation.state === "validating" ? t`Validating…` : t`Validate`}
          </Button>
          <p className="text-xs text-muted-foreground">
            {validation.state !== "done"
              ? t`The rules are picked from the document, as when sending. Nothing is sent or stored.`
              : validation.response.documentFormat
                ? t`Detected ${validation.response.documentFormat.name}. Nothing is sent or stored.`
                : t`Not a format Recommand sends, so the rules were picked from the document alone. Nothing is sent or stored.`}
          </p>
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-5">
        {validation.state === "idle" && (
          <p className="text-sm text-muted-foreground">
            {t`Check an XML document against the rules sending applies, such as EN 16931 and Peppol BIS Billing 3.0, before you send it.`}
          </p>
        )}
        {validation.state === "validating" && <p className="text-sm text-muted-foreground">{t`Validating the document…`}</p>}
        {validation.state === "failed" && (
          <p className="text-sm">{t`The document could not be validated. Try again in a moment.`}</p>
        )}
        {validation.state === "done" && (
          <ValidationResult
            response={validation.response}
            lineOf={lineOf}
            onFocusLine={(line) => {
              setFocusedLine(line);
              editor.current?.goToLine(line);
            }}
            onCopy={() => copyReport(validation.response)}
            onOpenInSendDocument={() => openInSendDocument(validation.xml)}
          />
        )}
      </div>
    </div>
  );
}

function ValidationResult({
  response,
  lineOf,
  onFocusLine,
  onCopy,
  onOpenInSendDocument,
}: {
  response: ValidateXmlResponse;
  lineOf: (xpath: string | null | undefined) => number | null;
  onFocusLine: (line: number) => void;
  onCopy: () => void;
  onOpenInSendDocument: () => void;
}) {
  const { t } = useTranslation();
  const findings = response.validation?.errors ?? [];
  const errorCount = findings.filter(isError).length;
  const warningCount = findings.length - errorCount;

  const heading = (() => {
    switch (response.validation?.result) {
      case "valid":
        return t`Valid`;
      case "invalid":
        return errorCount === 1 ? t`Not valid: 1 error` : t`Not valid: ${errorCount} errors`;
      case "not_supported":
        return t`Not checked`;
      default:
        return t`Validation failed`;
    }
  })();

  const explanation = (() => {
    switch (response.validation?.result) {
      case "valid":
        return warningCount > 0
          ? t`Sending this document would pass validation. The warnings below do not stop it.`
          : t`Sending this document would pass validation.`;
      case "invalid":
        return t`Sending this document would fail validation before it reaches the network. Fix the errors below and validate again.`;
      case "not_supported":
        return t`No rules are available for this kind of document, so nothing was checked. Sending it is not refused for validation.`;
      default:
        return t`The validation service could not be reached. Try again in a moment.`;
    }
  })();

  const tone = response.validation?.result === "valid" ? "positive" : response.validation?.result === "invalid" ? "attention" : "normal";

  return (
    <>
      <div className="flex flex-col gap-3">
        <h2 className="flex items-center gap-2 text-base font-title">
          <StatusPixel tone={tone} />
          {heading}
        </h2>
        <p className="text-sm text-body">{explanation}</p>
      </div>

      {findings.length > 0 && (
        <ul className="flex flex-col divide-y rounded-lg border">
          {findings.map((finding, index) => {
            const line = lineOf(finding.fieldName);
            const content = (
              <>
                <span className="flex items-baseline justify-between gap-3 text-xs">
                  <span className="flex min-w-0 items-baseline gap-2">
                    <StatusLabel tone={isError(finding) ? "attention" : "normal"} className="shrink-0 font-mono font-normal">
                      {finding.ruleCode ?? finding.source ?? t`Finding`}
                    </StatusLabel>
                    <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">{severityLabel(finding)}</span>
                  </span>
                  {line !== null && <span className="shrink-0 text-[11px] text-muted-foreground">{t`line ${line}`}</span>}
                </span>
                <span className="text-sm">{finding.errorMessage}</span>
                {finding.fieldName && (
                  <span className="font-mono text-[11px] [overflow-wrap:anywhere] text-muted-foreground">{finding.fieldName}</span>
                )}
              </>
            );
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: a rule can report the same place twice, so only the position tells findings apart.
              <li key={`${finding.ruleCode}-${finding.fieldName}-${index}`}>
                {line !== null ? (
                  <button
                    type="button"
                    onClick={() => onFocusLine(line)}
                    className="flex w-full flex-col gap-1 px-4 py-3 text-left hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {content}
                  </button>
                ) : (
                  <div className="flex flex-col gap-1 px-4 py-3">{content}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={onCopy}>
          {t`Copy report as JSON`}
        </Button>
        <Button variant="outline" size="sm" onClick={onOpenInSendDocument}>
          {t`Open in Send document`}
        </Button>
      </div>
    </>
  );
}
