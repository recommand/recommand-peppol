import { DetailSection } from "@core/components/detail-list";
import { Input } from "@core/components/ui/input";
import { useTranslation } from "@core/hooks/use-translation";
import { cn } from "@core/lib/utils";
import { Plus } from "lucide-react";
import { useMemo } from "react";
import type { LabelFormData } from "../types/label";

/**
 * The colours the theme offers for labels, as `label-*` colour tokens. A
 * label stores its colour as a hex code, so each swatch's value is read from
 * the theme's custom properties; a theme without the token leaves it out.
 */
const LABEL_COLOR_TOKENS = [
  { token: "green", className: "bg-label-green", ringClassName: "ring-label-green" },
  { token: "blue", className: "bg-label-blue", ringClassName: "ring-label-blue" },
  { token: "purple", className: "bg-label-purple", ringClassName: "ring-label-purple" },
  { token: "rose", className: "bg-label-rose", ringClassName: "ring-label-rose" },
  { token: "teal", className: "bg-label-teal", ringClassName: "ring-label-teal" },
  { token: "neutral", className: "bg-label-neutral", ringClassName: "ring-label-neutral" },
] as const;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export type LabelColorPreset = { token: string; className: string; ringClassName: string; hex: string };

export function getLabelColorPresets(): LabelColorPreset[] {
  if (typeof window === "undefined") return [];
  const styles = getComputedStyle(document.documentElement);
  return LABEL_COLOR_TOKENS.flatMap((preset) => {
    const hex = (
      styles.getPropertyValue(`--color-label-${preset.token}`) ||
      styles.getPropertyValue(`--label-${preset.token}`)
    ).trim();
    return HEX_COLOR.test(hex) ? [{ ...preset, hex: hex.toUpperCase() }] : [];
  });
}

export function useLabelColorPresets() {
  return useMemo(getLabelColorPresets, []);
}

type LabelFormProps = {
  value: LabelFormData;
  onChange: (value: LabelFormData) => void;
};

/** A label's name, colour and external ID, as edited in the label panel. */
export function LabelForm({ value, onChange }: LabelFormProps) {
  const { t } = useTranslation();
  const presets = useLabelColorPresets();
  const current = value.colorHex.toUpperCase();
  const isCustom = !presets.some((preset) => preset.hex === current);
  const tokenNames: Record<string, string> = {
    green: t`Green`,
    blue: t`Blue`,
    purple: t`Purple`,
    rose: t`Rose`,
    teal: t`Teal`,
    neutral: t`Grey`,
  };
  const ring = "ring-2 ring-offset-2 ring-offset-background";

  return (
    <>
      <DetailSection title={<label htmlFor="label-name">{t`Name`}</label>}>
        <Input
          id="label-name"
          value={value.name}
          onChange={(event) => onChange({ ...value, name: event.target.value })}
          required
          autoComplete="off"
        />
      </DetailSection>

      <DetailSection title={t`Colour`}>
        <div className="flex flex-wrap items-center gap-2 p-1" role="radiogroup" aria-label={t`Colour`}>
          {presets.map((preset) => {
            const selected = preset.hex === current;
            const name = tokenNames[preset.token] ?? preset.token;
            return (
              <button
                key={preset.token}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={name}
                title={name}
                onClick={() => onChange({ ...value, colorHex: preset.hex })}
                className={cn(
                  "size-5.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                  preset.className,
                  selected && ring,
                  selected && preset.ringClassName
                )}
              />
            );
          })}
          <label
            title={t`Custom colour`}
            className={cn(
              "relative flex size-5.5 cursor-pointer items-center justify-center rounded-sm border border-input text-muted-foreground focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2",
              isCustom && "border-transparent ring-foreground",
              isCustom && ring
            )}
            style={isCustom ? { backgroundColor: value.colorHex } : undefined}
          >
            {!isCustom && <Plus className="size-3.5" />}
            <input
              type="color"
              value={HEX_COLOR.test(value.colorHex) ? value.colorHex : "#000000"}
              onChange={(event) => onChange({ ...value, colorHex: event.target.value.toUpperCase() })}
              aria-label={t`Custom colour`}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
          </label>
          {isCustom && <span className="font-mono text-xs text-muted-foreground">{value.colorHex}</span>}
        </div>
      </DetailSection>

      <DetailSection title={<label htmlFor="label-external-id">{t`External ID`}</label>}>
        <Input
          id="label-external-id"
          value={value.externalId ?? ""}
          onChange={(event) => onChange({ ...value, externalId: event.target.value || null })}
          className="font-mono md:text-xs"
          autoComplete="off"
        />
        <p className="text-xs text-muted-foreground">
          {t`Optional. Keep the matching tag or status from your ERP here, so your integration can map labels both ways.`}
        </p>
      </DetailSection>
    </>
  );
}
