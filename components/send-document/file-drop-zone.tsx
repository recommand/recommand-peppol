import { Button } from '@core/components/ui/button';
import { cn } from '@core/lib/utils';
import { Upload } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';

/** A place to drop files on, with a button to choose them instead. */
export function FileDropZone({
  id,
  accept,
  multiple = false,
  title,
  hint,
  buttonLabel,
  action,
  onFiles,
}: {
  id?: string;
  accept: string;
  multiple?: boolean;
  title: ReactNode;
  hint?: ReactNode;
  buttonLabel: string;
  /** Shown after the button, such as one that removes the chosen file. */
  action?: ReactNode;
  onFiles: (files: File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const take = (list: FileList | null | undefined) => {
    const files = Array.from(list ?? []);
    if (files.length > 0) onFiles(multiple ? files : files.slice(0, 1));
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dropping is an extra; the button chooses files with the keyboard.
    <div
      className={cn(
        'flex items-center gap-3 rounded-lg border border-dashed px-4 py-3 transition-colors',
        isDragging && 'border-primary bg-active',
      )}
      onDragEnter={(event) => {
        event.preventDefault();
        setIsDragging(true);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(event) => {
        event.preventDefault();
        setIsDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setIsDragging(false);
        take(event.dataTransfer.files);
      }}
    >
      <Upload className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-sm break-words">{title}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(event) => {
          take(event.target.files);
          event.target.value = '';
        }}
      />
      <Button type="button" variant="outline" size="sm" onClick={() => inputRef.current?.click()}>
        {buttonLabel}
      </Button>
      {action}
    </div>
  );
}
