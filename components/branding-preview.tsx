import { useTranslation } from "@core/hooks/use-translation";
import { ShieldCheck } from "lucide-react";
import { BrandingScope } from "@peppol/components/branded-page";
import type { BrandingFontId } from "@peppol/lib/branding";

export type BrandingPreviewProps = {
  displayName: string | null;
  logoUrl: string | null;
  primaryColor: string | null;
  primaryTextColor: string | null;
  secondaryColor: string | null;
  /** In pixels. */
  cornerRadius: number | null;
  fontFamily: BrandingFontId | null;
};

/**
 * A small mock-up of the start of the company verification page, as a team's
 * customers see it with this branding. It applies the branding through the same
 * `BrandingScope` as the real pages, and uses the same kinds of elements (a card,
 * an input, a link and a button), so colours, corners and the font look the same as there.
 */
export function BrandingPreview({
  displayName,
  logoUrl,
  primaryColor,
  primaryTextColor,
  secondaryColor,
  cornerRadius,
  fontFamily,
}: BrandingPreviewProps) {
  const { t } = useTranslation();
  const name = displayName || "Recommand";
  const exampleCompany = "Example Company";

  return (
    <BrandingScope
      primaryColor={primaryColor}
      primaryTextColor={primaryTextColor}
      secondaryColor={secondaryColor}
      cornerRadius={cornerRadius}
      fontFamily={fontFamily}
      className="rounded-lg border bg-muted/30 px-6 py-8"
    >
      <div aria-label={t`Preview of the branding`} className="space-y-6">
        <div className="flex h-10 items-center justify-center">
          {logoUrl ? (
            <img src={logoUrl} alt={name} className="h-10 max-w-48 object-contain" />
          ) : (
            <span className="text-lg font-semibold tracking-tight">{name}</span>
          )}
        </div>
        <div className="space-y-2 text-center">
          <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
            <ShieldCheck className="h-6 w-6 text-primary" />
          </div>
          <h3 className="text-lg font-semibold">{t`Company Verification`}</h3>
          <p className="text-sm text-muted-foreground">
            {t`Verify your identity as a representative of ${exampleCompany} to activate this company on the Peppol network.`}
          </p>
        </div>
        <div className="space-y-3 rounded-xl border bg-card p-4 text-card-foreground shadow-sm">
          <p className="text-sm font-medium">{t`First name`}</p>
          <div className="flex h-9 items-center rounded-md border px-3 text-sm text-muted-foreground">John</div>
          <p className="text-sm text-muted-foreground">
            {t`I accept the`}{" "}
            <span className="text-primary underline underline-offset-4">{t`terms and conditions`}</span>
          </p>
        </div>
        <button
          type="button"
          tabIndex={-1}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
        >
          <ShieldCheck className="h-4 w-4" />
          {t`Continue to Identity Verification`}
        </button>
        <p className="text-center text-xs text-muted-foreground">{t`Powered by Recommand`}</p>
      </div>
    </BrandingScope>
  );
}
