import { X } from "lucide-react";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";

interface LabelBadgeProps {
  name: string;
  colorHex: string;
  onRemove?: () => void;
  className?: string;
}

/**
 * A label on a document: its colour as a square and its name, as the labels
 * page shows it, with a button to take it off when `onRemove` is given.
 */
export function LabelBadge({ name, colorHex, onRemove, className }: LabelBadgeProps) {
  const { t } = useTranslation();
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 rounded-sm bg-accent px-2 py-1 text-xs whitespace-nowrap",
        className
      )}
    >
      <span aria-hidden className="size-2 shrink-0" style={{ backgroundColor: colorHex }} />
      <span className="truncate">{name}</span>
      {onRemove && (
        <button
          type="button"
          className="-mr-0.5 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
          aria-label={t`Remove label ${name}`}
          title={t`Remove label ${name}`}
        >
          <X className="size-3" />
        </button>
      )}
    </span>
  );
}
