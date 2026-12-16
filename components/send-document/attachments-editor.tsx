import { Button } from "@core/components/ui/button";
import { toast } from "@core/components/ui/sonner";
import { Paperclip, Trash2 } from "lucide-react";
import type { Attachment } from "@peppol/utils/parsing/invoice/schemas";
import { useTranslation } from "@core/hooks/use-translation";
import { FileDropZone } from "./file-drop-zone";
import type { Updater } from "./document-updates";

interface AttachmentsEditorProps {
  attachments: Attachment[];
  /** Receives an updater, applied to the latest list: files are read one drop at a time. */
  onChange: (update: Updater<Attachment[]>) => void;
}

const ALLOWED_EXTENSIONS = ["csv", "pdf", "png", "jpg", "jpeg", "xlsx", "ods"];

function readAttachment(file: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("Unreadable file"));
        return;
      }
      // A data URL, such as "data:application/pdf;base64,…".
      resolve({
        id: file.name,
        filename: file.name,
        mimeCode: file.type || "application/octet-stream",
        description: null,
        embeddedDocument: result.split(",")[1] || "",
        url: null,
      });
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function AttachmentsEditor({
  attachments,
  onChange,
}: AttachmentsEditorProps) {
  const { t } = useTranslation();

  const addFiles = async (files: File[]) => {
    const allowed = files.filter((file) =>
      ALLOWED_EXTENSIONS.includes(file.name.split(".").pop()?.toLowerCase() ?? "")
    );
    if (allowed.length < files.length) {
      toast.error(
        t`Unsupported file type. Allowed types: CSV, PDF, PNG, JPG, XLSX, ODS.`
      );
    }
    if (allowed.length === 0) return;
    try {
      const added = await Promise.all(allowed.map(readAttachment));
      onChange((current) => [...current, ...added]);
    } catch {
      toast.error(t`Failed to read file`);
    }
  };

  const handleRemove = (index: number) => {
    onChange((current) => current.filter((_, i) => i !== index));
  };

  return (
    <div className="flex flex-col gap-3">
      <FileDropZone
        id="attachments-upload"
        accept=".csv,.pdf,.png,.jpg,.jpeg,.xlsx,.ods"
        multiple
        title={t`Drop files here to attach them`}
        hint={t`CSV, PDF, PNG, JPG, XLSX or ODS. Files are embedded in the Peppol document.`}
        buttonLabel={t`Choose files`}
        onFiles={addFiles}
      />

      {attachments.length > 0 && (
        <ul className="flex flex-col divide-y rounded-lg border">
          {attachments.map((attachment, index) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: two files may share a name.
              key={index}
              className="flex items-center justify-between gap-2 py-1.5 pr-1.5 pl-3"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="truncate text-sm" title={attachment.filename || undefined}>
                  {attachment.filename || t`Attachment ${index + 1}`}
                </span>
              </span>
              <Button
                type="button"
                variant="ghost-destructive"
                size="icon-sm"
                onClick={() => handleRemove(index)}
                aria-label={t`Remove attachment`}
                title={t`Remove attachment`}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
