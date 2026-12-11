import type { ReactElement, ReactNode } from "react";
import { useState } from "react";
import { Check, Loader2 } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@core/components/ui/popover";
import type { Label } from "@peppol/types/label";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";

interface DocumentLabelPickerProps {
  labels: Label[];
  assignedLabels: Pick<Label, "id">[];
  trigger: ReactElement;
  onAssign: (label: Label) => Promise<void> | void;
  onUnassign?: (label: Label) => Promise<void> | void;
  showAssignedLabels?: boolean;
  title?: string;
  emptyText?: string;
  align?: "start" | "center" | "end";
}

export function DocumentLabelPicker({
  labels,
  assignedLabels,
  trigger,
  onAssign,
  onUnassign,
  showAssignedLabels = false,
  title,
  emptyText,
  align = "start",
}: DocumentLabelPickerProps) {
  const { t } = useTranslation();
  const resolvedTitle = title ?? t`Assign labels`;
  const resolvedEmptyText = emptyText ?? t`No available labels`;
  const [updatingLabelId, setUpdatingLabelId] = useState<string | null>(null);
  const assignedLabelIds = new Set(assignedLabels.map((label) => label.id));
  const visibleLabels = showAssignedLabels
    ? labels
    : labels.filter((label) => !assignedLabelIds.has(label.id));

  const handleSelect = async (label: Label) => {
    const isAssigned = assignedLabelIds.has(label.id);

    if (updatingLabelId || (isAssigned && !onUnassign)) return;

    setUpdatingLabelId(label.id);

    try {
      if (isAssigned) {
        await onUnassign?.(label);
      } else {
        await onAssign(label);
      }
    } finally {
      setUpdatingLabelId(null);
    }
  };

  return (
    <Popover>
      <PopoverTrigger render={trigger} />
      <PopoverContent className="w-64 p-0" align={align}>
        <div className="p-2">
          <div className="mb-2 text-sm font-medium">{resolvedTitle}</div>
          <div className="max-h-64 space-y-1 overflow-y-auto">
            {visibleLabels.map((label) => {
              const isAssigned = assignedLabelIds.has(label.id);
              const isUpdating = updatingLabelId === label.id;

              return (
                <button
                  key={label.id}
                  type="button"
                  disabled={updatingLabelId !== null}
                  aria-pressed={isAssigned}
                  onClick={() => handleSelect(label)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-50"
                >
                  {/* A document can carry several labels, so a checkbox, as every multiple choice shows */}
                  {isUpdating ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  ) : (
                    <span
                      aria-hidden
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center rounded-sm border border-primary",
                        isAssigned ? "bg-primary text-primary-foreground" : "opacity-50"
                      )}
                    >
                      {isAssigned && <Check className="size-3.5" />}
                    </span>
                  )}
                  {/* The label's colour as a square, as LabelBadge shows it */}
                  <span aria-hidden className="size-2 shrink-0" style={{ backgroundColor: label.colorHex }} />
                  <span className="flex-1">{label.name}</span>
                </button>
              );
            })}
            {visibleLabels.length === 0 && (
              <div className="px-2 py-1.5 text-sm text-muted-foreground">
                {resolvedEmptyText}
              </div>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
