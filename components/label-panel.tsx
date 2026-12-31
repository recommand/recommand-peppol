import { CodeBlock } from "@core/components/code-block";
import { ConfirmDialog } from "@core/components/confirm-dialog";
import { DetailItem, DetailList, DetailSection } from "@core/components/detail-list";
import { fieldLabelClassName } from "@core/components/form-section";
import { SidePanel } from "@core/components/side-panel";
import { Button } from "@core/components/ui/button";
import { toast } from "@core/components/ui/sonner";
import { Spinner } from "@core/components/ui/spinner";
import { useDateFormat } from "@core/hooks/use-date-format";
import { useTranslation } from "@core/hooks/use-translation";
import { formatNumber } from "@core/lib/number-format";
import { cn } from "@core/lib/utils";
import { Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { LabelForm } from "./label-form";
import type { Label, LabelFormData } from "../types/label";

export type LabelRuleUsage = { id: string; name: string; enabled: boolean; eventType: string };

type LabelPanelProps = {
  /** The label to edit, or null to create one. */
  label: Label | null;
  defaultColorHex: string;
  documentCount: number | undefined;
  /** The rules that use the label, or null for who may not see the rules. */
  rules: LabelRuleUsage[] | null;
  showsDocumentCount: boolean;
  /** Whether the user can change the label; without it the panel only shows it. */
  canEdit: boolean;
  onClose: () => void;
  onSave: (data: LabelFormData) => Promise<boolean>;
  /** Deletes the label; throws when it is not deleted. Left out for who can't. */
  onDelete?: () => Promise<void>;
  /** Reports whether the form has unsaved changes, so the page can ask before they are lost. */
  onDirtyChange?: (isDirty: boolean) => void;
};

/**
 * The label selected on the labels page, or a new one: its name, colour and
 * external ID to edit, how to assign it through the API, and what uses it.
 */
export function LabelPanel({
  label,
  defaultColorHex,
  documentCount,
  showsDocumentCount,
  rules,
  canEdit,
  onClose,
  onSave,
  onDelete,
  onDirtyChange,
}: LabelPanelProps) {
  const { t, language } = useTranslation();
  const { format } = useDateFormat();
  const initial: LabelFormData = label
    ? { name: label.name, colorHex: label.colorHex, externalId: label.externalId }
    : { name: "", colorHex: defaultColorHex, externalId: null };
  const [value, setValue] = useState<LabelFormData>(initial);
  const [isSaving, setIsSaving] = useState(false);
  // A new label is saved once created; the page then opens it in its own panel.
  const [isCreated, setIsCreated] = useState(false);

  const hasChanges =
    value.name !== initial.name ||
    value.colorHex.toUpperCase() !== initial.colorHex.toUpperCase() ||
    (value.externalId ?? "") !== (initial.externalId ?? "");
  const isDirty = hasChanges && !isCreated;
  const canSave = value.name.trim().length > 0 && (!label || hasChanges) && !isSaving && !isCreated;

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    setIsSaving(true);
    try {
      const normalized = { ...value, name: value.name.trim(), externalId: value.externalId?.trim() || null };
      const saved = await onSave(normalized);
      if (!saved) return;
      // The form shows what was saved, so it matches the label again.
      setValue(normalized);
      if (!label) setIsCreated(true);
    } finally {
      setIsSaving(false);
    }
  };

  const ruleEvent = (eventType: string) =>
    eventType.includes("label.assigned")
      ? t`on label assigned`
      : eventType.includes("label.unassigned")
        ? t`on label removed`
        : null;

  const path = label ? `/api/v1/documents/{documentId}/labels/${label.id}` : "";

  return (
    <SidePanel
      eyebrow={
        <span className={cn("flex items-center gap-2", fieldLabelClassName)}>
          <span className="size-2.5 shrink-0" style={{ backgroundColor: value.colorHex }} />
          {t`Label`}
        </span>
      }
      title={
        // On one line, so a long name typed in the form does not move the form
        <span className="block truncate">
          {label ? value.name.trim() || label.name : value.name.trim() || t`New label`}
        </span>
      }
      subtitle={
        label ? (
          <>
            <button
              type="button"
              className="inline-flex items-center gap-1 font-mono hover:text-foreground"
              onClick={() => {
                navigator.clipboard.writeText(label.id);
                toast.success(t`Label ID copied to clipboard`);
              }}
              title={t`Copy label ID`}
            >
              {label.id}
              <Copy className="size-3" />
            </button>
            {" · "}
            {t`created ${format(label.createdAt, "date")}`}
          </>
        ) : (
          t`Labels are shared by every company in this team.`
        )
      }
      onClose={onClose}
      footer={
        canEdit && (
          <>
            <Button type="submit" form="label-panel-form" size="sm" disabled={!canSave}>
              {isSaving && <Spinner aria-hidden />}
              {label ? t`Save` : t`Create label`}
            </Button>
            {!label && (
              <Button variant="outline" size="sm" onClick={onClose}>
                {t`Cancel`}
              </Button>
            )}
          </>
        )
      }
      footerEnd={
        label &&
        onDelete && (
          <ConfirmDialog
            title={t`Delete label`}
            description={t`The label is removed from every document and supplier it is on. This cannot be undone.`}
            confirmButtonText={t`Delete label`}
            onConfirm={onDelete}
            trigger={
              <Button variant="destructive" size="sm">
                {t`Delete`}
              </Button>
            }
          />
        )
      }
    >
      <form id="label-panel-form" onSubmit={handleSubmit}>
        <fieldset className="flex min-w-0 flex-col gap-6" disabled={!canEdit}>
          <LabelForm value={value} onChange={setValue} focusName={!label} />
        </fieldset>
      </form>

      {label && (
        <>
          <DetailSection title={t`Assign from the API`}>
            {/* Room at the right for the copy button, so it does not cover the path */}
            <CodeBlock code={`POST   ${path}\nDELETE ${path}`} copyable />
            <p className="text-xs text-muted-foreground">{t`DELETE on the same path removes it again.`}</p>
          </DetailSection>

          {(showsDocumentCount || rules !== null) && (
            <DetailSection title={t`Used by`}>
              <DetailList>
                {showsDocumentCount && (
                  <DetailItem label={t`Documents`}>
                    {documentCount === undefined ? "—" : formatNumber(documentCount, language)}
                  </DetailItem>
                )}
                {rules === null ? null : rules.length === 0 ? (
                  <DetailItem label={t`Rules`}>
                    <Link to="/webhooks" className="text-muted-foreground hover:text-foreground hover:underline">
                      {t`None`}
                    </Link>
                  </DetailItem>
                ) : (
                  rules.map((rule) => {
                    const event = ruleEvent(rule.eventType);
                    return (
                      <DetailItem key={rule.id} label={t`Rule`}>
                        <Link to={`/webhooks/${rule.id}`} className="hover:underline">
                          {event ? `${rule.name} · ${event}` : rule.name}
                        </Link>
                        {!rule.enabled && <span className="text-muted-foreground"> · {t`disabled`}</span>}
                      </DetailItem>
                    );
                  })
                )}
              </DetailList>
            </DetailSection>
          )}
        </>
      )}
    </SidePanel>
  );
}
