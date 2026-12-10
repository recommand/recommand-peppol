import { useState } from "react";
import { FormField, FormGrid } from "@core/components/form-section";
import { Button } from "@core/components/ui/button";
import { Input } from "@core/components/ui/input";
import { toast } from "@core/components/ui/sonner";
import { FileCode } from "lucide-react";
import { CodeTextarea } from "./code-textarea";
import { FileDropZone } from "./file-drop-zone";
import { useFieldError } from "./send-errors";
import { useTranslation } from "@core/hooks/use-translation";

const MAX_XML_BYTES = 5 * 1024 * 1024;

interface XmlFormProps {
  document: string;
  onChange: (document: string) => void;
  doctypeId?: string;
  onDoctypeIdChange: (id: string) => void;
  processId?: string;
  onProcessIdChange: (id: string) => void;
}

export function XmlForm({
  document,
  onChange,
  doctypeId,
  onDoctypeIdChange,
  processId,
  onProcessIdChange,
}: XmlFormProps) {
  const { t } = useTranslation();
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const errors = {
    document: useFieldError("document"),
    doctypeId: useFieldError("doctypeId"),
    processId: useFieldError("processId"),
  };

  const loadFile = async ([file]: File[]) => {
    if (!file) return;
    if (file.size > MAX_XML_BYTES) {
      toast.error(t`XML file is too large (max 5MB)`);
      return;
    }
    if (!file.name.toLowerCase().endsWith(".xml") && !file.type.toLowerCase().includes("xml")) {
      toast.error(t`Please upload an XML file`);
      return;
    }
    try {
      onChange(await file.text());
      setUploadedFileName(file.name);
    } catch {
      toast.error(t`Failed to read file`);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <FormGrid>
        <FormField
          label={t`Document type ID`}
          htmlFor="doctypeId"
          optional
          help={t`Leave empty to detect it from the XML.`}
          error={errors.doctypeId}
        >
          <Input
            id="doctypeId"
            className="font-mono"
            value={doctypeId || ""}
            onChange={(e) => onDoctypeIdChange(e.target.value)}
            aria-invalid={!!errors.doctypeId || undefined}
            aria-describedby="doctypeId-help"
          />
        </FormField>
        <FormField
          label={t`Process ID`}
          htmlFor="processId"
          optional
          help={t`Leave empty to derive it from the document type.`}
          error={errors.processId}
        >
          <Input
            id="processId"
            className="font-mono"
            value={processId || ""}
            onChange={(e) => onProcessIdChange(e.target.value)}
            aria-invalid={!!errors.processId || undefined}
            aria-describedby="processId-help"
          />
        </FormField>
      </FormGrid>

      <FormField
        label={t`XML document`}
        htmlFor="xmlDocument"
        help={t`Upload or paste your UBL-formatted XML document here. The document should be compliant with the Peppol BIS 3.0 standard.`}
        error={errors.document}
      >
        <div className="flex flex-col gap-3">
          <FileDropZone
            accept=".xml,text/xml,application/xml"
            title={t`Drop an XML file here to load it`}
            hint={t`Up to 5 MB. It replaces the XML below.`}
            buttonLabel={t`Choose file`}
            onFiles={loadFile}
          />
          {uploadedFileName && (
            <div className="flex items-center justify-between gap-2 rounded-lg border py-1.5 pr-1.5 pl-3">
              <span className="flex min-w-0 items-center gap-2">
                <FileCode className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="truncate text-sm" title={uploadedFileName}>
                  {uploadedFileName}
                </span>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setUploadedFileName(null);
                  onChange("");
                }}
              >
                {t`Clear`}
              </Button>
            </div>
          )}
          <CodeTextarea
            id="xmlDocument"
            value={document}
            onChange={onChange}
            language="xml"
            required
          />
        </div>
      </FormField>
    </div>
  );
}
