import { CodeBlock } from "@core/components/code-block";
import { ConfirmDialog } from "@core/components/confirm-dialog";
import { DetailItem, DetailList, DetailSection } from "@core/components/detail-list";
import { SidePanel } from "@core/components/side-panel";
import { Button } from "@core/components/ui/button";
import { toast } from "@core/components/ui/sonner";
import { useTranslation } from "@core/hooks/use-translation";
import { Copy, Loader2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { LabelForm } from "./label-form";
import type { Label, LabelFormData } from "../types/label";

export type LabelRuleUsage = { id: string; name: string; enabled: boolean; eventType: string };

type LabelPanelProps = {
  /** The label to edit, or null to create one. */
  label: Label | null;
  defaultColorHex: string;
  documentCount: number | undefined;
  rules: LabelRuleUsage[];
  onClose: () => void;
  onSave: (data: LabelFormData) => Promise<boolean>;
  onDelete: () => Promise<void>;
};

/**
 * The label selected on the labels page, or a new one: its name, colour and
 * external ID to edit, how to assign it through the API, and what uses it.
 */
export function LabelPanel({
  label,
  defaultColorHex,
  documentCount,
  rules,
  onClose,
  onSave,
  onDelete,
}: LabelPanelProps) {
  const { t, language } = useTranslation();
  const initial: LabelFormData = label
    ? { name: label.name, colorHex: label.colorHex, externalId: label.externalId }
    : { name: "", colorHex: defaultColorHex, externalId: null };
  const [value, setValue] = useState<LabelFormData>(initial);
  const [isSaving, setIsSaving] = useState(false);

  const isDirty =
    value.name !== initial.name ||
    value.colorHex.toUpperCase() !== initial.colorHex.toUpperCase() ||
    (value.externalId ?? "") !== (initial.externalId ?? "");
  const canSave = value.name.trim().length > 0 && (!label || isDirty) && !isSaving;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    setIsSaving(true);
    try {
      await onSave({ ...value, name: value.name.trim(), externalId: value.externalId?.trim() || null });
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
        <span className="flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          <span className="size-2.5 shrink-0" style={{ backgroundColor: value.colorHex }} />
          {t`Label`}
        </span>
      }
      title={label ? value.name.trim() || label.name : value.name.trim() || t`New label`}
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
            {t`created ${new Date(label.createdAt).toLocaleDateString(language, { day: "numeric", month: "short", year: "numeric" })}`}
          </>
        ) : (
          t`Labels are shared by every company in this team.`
        )
      }
      onClose={onClose}
      footer={
        <>
          <Button type="submit" form="label-panel-form" size="sm" disabled={!canSave}>
            {isSaving && <Loader2 className="animate-spin" />}
            {label ? t`Save` : t`Create label`}
          </Button>
          {label ? (
            <ConfirmDialog
              title={t`Delete label`}
              description={t`The label is removed from every document and supplier it is on. This cannot be undone.`}
              confirmButtonText={t`Delete`}
              onConfirm={onDelete}
              trigger={
                <Button variant="destructive" size="sm">
                  {t`Delete`}
                </Button>
              }
            />
          ) : (
            <Button variant="outline" size="sm" onClick={onClose}>
              {t`Cancel`}
            </Button>
          )}
        </>
      }
    >
      <form id="label-panel-form" onSubmit={handleSubmit} className="flex flex-col gap-6">
        <LabelForm value={value} onChange={setValue} />
      </form>

      {label && (
        <>
          <DetailSection title={t`Assign from the API`}>
            <CodeBlock code={`POST   ${path}\nDELETE ${path}`} copyable />
            <p className="text-xs text-muted-foreground">{t`DELETE on the same path removes it again.`}</p>
          </DetailSection>

          <DetailSection title={t`Used by`}>
            <DetailList>
              <DetailItem label={t`Documents`}>
                {documentCount === undefined ? "—" : documentCount.toLocaleString(language)}
              </DetailItem>
              {rules.length === 0 ? (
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
        </>
      )}
    </SidePanel>
  );
}
