import { FormField } from "@core/components/form-section";
import { Button } from "@core/components/ui/button";
import { toast } from "@core/components/ui/sonner";
import { useTranslation } from "@core/hooks/use-translation";
import { customPdfTemplatesGuide, MAX_PDF_TEMPLATE_LENGTH } from "@peppol/utils/parsing/send-document";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { FileDropZone } from "./file-drop-zone";
import { useFieldError } from "./send-errors";

/** An HTML file with the user's own layout for the generated PDF. It goes with this document only. */
export function TemplateField({
  template,
  onChange,
}: {
  template: string | undefined;
  onChange: (template: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const [filename, setFilename] = useState("");
  const error = useFieldError("pdfGeneration.template");
  const id = "pdf-generation-template";

  const readTemplate = async ([file]: File[]) => {
    if (!/\.html?$/i.test(file.name)) {
      toast.error(t`Choose an HTML file.`);
      return;
    }
    try {
      const content = await file.text();
      if (!content.trim()) {
        toast.error(t`The template is empty.`);
      } else if (content.length > MAX_PDF_TEMPLATE_LENGTH) {
        toast.error(t`The template is larger than ${MAX_PDF_TEMPLATE_LENGTH.toLocaleString()} characters.`);
      } else {
        setFilename(file.name);
        onChange(content);
      }
    } catch {
      toast.error(t`Failed to read file`);
    }
  };

  return (
    <FormField
      label={t`Custom template`}
      htmlFor={id}
      optional
      error={error}
      help={
        <>
          {t`Used for this document only. If you attach a PDF, a Factur-X / ZUGFeRD file uses the layout of that PDF.`}{" "}
          <a href={customPdfTemplatesGuide} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            {t`How to write a template`}
          </a>
        </>
      }
    >
      <FileDropZone
        id={id}
        accept=".html,.htm"
        title={template ? filename : t`Drop an HTML file here to use your own layout`}
        buttonLabel={template ? t`Replace` : t`Choose file`}
        onFiles={readTemplate}
        action={
          template && (
            <Button
              type="button"
              variant="ghost-destructive"
              size="icon-sm"
              onClick={() => onChange(undefined)}
              aria-label={t`Remove template`}
              title={t`Remove template`}
            >
              <Trash2 />
            </Button>
          )
        }
      />
    </FormField>
  );
}
