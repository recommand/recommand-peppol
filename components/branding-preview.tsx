import { useTranslation } from "@core/hooks/use-translation";
import { AppLogo } from "@core/components/app-logo";
import { StatusPixel } from "@core/components/ui/status-pixel";
import { cn } from "@core/lib/utils";
import { SUPPORT_EMAIL } from "@peppol/components/company-verification/layout";
import { BrandingScope } from "@peppol/components/branding-scope";
import type { BrandingFontId } from "@peppol/lib/branding";

export type BrandingPreviewProps = {
  displayName: string | null;
  logoUrl: string | null;
  primaryColor: string | null;
  primaryTextColor: string | null;
  secondaryColor: string | null;
  secondaryTextColor: string | null;
  backgroundColor: string | null;
  backgroundTextColor: string | null;
  /** In pixels. */
  cornerRadius: number | null;
  fontFamily: BrandingFontId | null;
  supportEmail: string | null;
};

/**
 * A small mock-up of the company verification page, as a team's customers see it
 * with this branding. It applies the branding through the same `BrandingScope` as
 * the real pages, and uses the same kinds of elements (the top bar, the steps, an
 * input, a checkbox with a link, a button and the summary on the secondary
 * surface), so colours, corners and the font look the same as there.
 */
export function BrandingPreview({
  displayName,
  logoUrl,
  primaryColor,
  primaryTextColor,
  secondaryColor,
  secondaryTextColor,
  backgroundColor,
  backgroundTextColor,
  cornerRadius,
  fontFamily,
  supportEmail,
}: BrandingPreviewProps) {
  const { t } = useTranslation();
  const exampleCompany = "Example Company";
  const steps = [t`Your details`, t`Mandate`, t`Identity check`];

  return (
    <BrandingScope
      primaryColor={primaryColor}
      primaryTextColor={primaryTextColor}
      secondaryColor={secondaryColor}
      secondaryTextColor={secondaryTextColor}
      backgroundColor={backgroundColor}
      backgroundTextColor={backgroundTextColor}
      cornerRadius={cornerRadius}
      fontFamily={fontFamily}
      className="@container overflow-hidden rounded-lg border bg-background"
    >
      <div aria-label={t`Preview of the branding`} className="pointer-events-none select-none">
        <div className="flex h-12 items-center gap-3 border-b bg-background px-4">
          {logoUrl ? (
            <img src={logoUrl} alt={displayName ?? ""} className="h-6 w-auto max-w-32 object-contain object-left" />
          ) : displayName ? (
            <span className="truncate text-sm font-semibold tracking-tight text-foreground">{displayName}</span>
          ) : (
            <AppLogo className="h-[18px] w-auto" />
          )}
          <span className="h-4 w-px bg-border" aria-hidden />
          <span className="truncate text-xs text-foreground/80">{t`Company verification`}</span>
        </div>

        <div className="flex flex-col gap-4 p-4 @md:flex-row">
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <div className="flex flex-col gap-1">
              <p className="text-table-head text-muted-foreground uppercase">{exampleCompany}</p>
              <p className="text-lg font-semibold tracking-tight text-foreground">{t`Company verification`}</p>
            </div>
            <ol className="flex items-center gap-2">
              {steps.map((label, index) => (
                <li key={label} className={cn("flex min-w-0 items-center gap-2", index > 0 && "flex-1")}>
                  {index > 0 && <span aria-hidden className="h-px min-w-2 flex-1 bg-border" />}
                  <StatusPixel size="lg" shape={index === 0 ? "half" : "outline"} />
                  <span className={cn("truncate text-xs", index === 0 ? "font-semibold text-foreground" : "text-muted-foreground")}>
                    {label}
                  </span>
                </li>
              ))}
            </ol>
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium text-foreground">{t`First name`}</p>
              <div className="flex h-9 items-center rounded-md border px-3 text-sm text-foreground">John</div>
            </div>
            <div className="flex items-start gap-2">
              <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-primary text-[10px] leading-none text-primary-foreground">
                ✓
              </span>
              <span className="text-[13px] leading-[18px] text-foreground/80">
                {t`I accept the`} <span className="text-primary underline decoration-1">{t`terms and conditions`}</span>
              </span>
            </div>
            <div className="flex">
              <span className="inline-flex h-10 items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground">
                {t`Continue to the mandate`}
              </span>
            </div>
          </div>

          <div className="flex w-full flex-col gap-2 rounded-lg bg-muted p-4 @md:w-48 @md:shrink-0">
            <p className="text-table-head text-muted-foreground uppercase">{t`What you confirm`}</p>
            <div className="flex justify-between gap-2 text-xs">
              <span className="text-muted-foreground">{t`Company`}</span>
              <span className="truncate text-foreground">{exampleCompany}</span>
            </div>
            <div className="flex justify-between gap-2 text-xs">
              <span className="text-muted-foreground">{t`Representative`}</span>
              <span className="truncate text-foreground">John Doe</span>
            </div>
            <span className="mt-1 text-xs text-primary underline decoration-1">{t`Forward this request`}</span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t bg-background px-4 py-2.5">
          <span className="text-table-head text-primary uppercase underline decoration-1">{supportEmail || SUPPORT_EMAIL}</span>
          <span className="text-table-head text-muted-foreground uppercase">{t`Powered by Recommand`}</span>
        </div>
      </div>
    </BrandingScope>
  );
}
