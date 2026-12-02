import { useTranslation } from "@core/hooks/use-translation";
import { ShieldCheck } from "lucide-react";
import { effectiveTextColor } from "@peppol/lib/branding";

export type BrandingPreviewProps = {
  displayName: string | null;
  logoUrl: string | null;
  primaryColor: string | null;
  primaryTextColor: string | null;
};

/**
 * A small mock-up of how a team's branding looks to its customers, shown on the
 * start of the company verification page as an example. Without a primary colour
 * it uses the page's own colour, as the branded pages do.
 */
export function BrandingPreview({
  displayName,
  logoUrl,
  primaryColor,
  primaryTextColor,
}: BrandingPreviewProps) {
  const { t } = useTranslation();
  const accent = primaryColor ?? undefined;
  const accentText = primaryColor ? effectiveTextColor(primaryColor, primaryTextColor) : undefined;
  const name = displayName || "Recommand";

  return (
    <div className="rounded-lg border bg-background p-6" aria-label={t`Preview of the branding`}>
      <div className="flex h-10 items-center">
        {logoUrl ? (
          <img src={logoUrl} alt={name} className="h-10 max-w-48 object-contain object-left" />
        ) : (
          <span className="text-base font-semibold">{name}</span>
        )}
      </div>
      <div className="mt-6 space-y-3 text-center">
        <div
          className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-full bg-primary/10"
          style={accent ? { backgroundColor: `${accent}1a` } : undefined}
        >
          <ShieldCheck className="h-6 w-6 text-primary" style={accent ? { color: accent } : undefined} />
        </div>
        <h3 className="text-lg font-semibold">{t`Verify your company`}</h3>
        <p className="text-sm text-muted-foreground">
          {t`${name} asks you to confirm that you represent Example Company.`}
        </p>
        <button
          type="button"
          tabIndex={-1}
          className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
          style={accent ? { backgroundColor: accent, color: accentText } : undefined}
        >
          {t`Continue`}
        </button>
      </div>
      <p className="mt-6 text-center text-xs text-muted-foreground">{t`Powered by Recommand`}</p>
    </div>
  );
}
