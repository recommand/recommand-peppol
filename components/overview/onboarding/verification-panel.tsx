import { AsyncButton } from "@core/components/async-button";
import { toast } from "@core/components/ui/sonner";
import { StatusPixel } from "@core/components/ui/status-pixel";
import { useTranslation } from "@core/hooks/use-translation";
import { createVerificationSession } from "@peppol/components/companies/verification-callout";
import type { OnboardingCompany } from "./use-overview-onboarding";
import type { ComponentProps } from "react";

/** When something happened: the time for today, the date and time before that. */
export function formatMoment(iso: string, language: string): string {
  const moment = new Date(iso);
  const isToday = moment.toDateString() === new Date().toDateString();
  return new Intl.DateTimeFormat(
    language,
    isToday ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }
  ).format(moment);
}

/**
 * Where a company's verification stands, under its step in the checklist, with
 * the link to verify: to open here, or to copy for the person who represents
 * the company.
 */
export function VerificationPanel({ teamId, company }: { teamId: string; company: OnboardingCompany }) {
  const { t, language } = useTranslation();
  const status = company.verification?.status ?? null;

  const state: { label: string; pixel: Pick<ComponentProps<typeof StatusPixel>, "shape" | "tone">; body: string; canStart: boolean } =
    status === "inReview"
      ? {
          label: t`In review`,
          pixel: { shape: "half" },
          body: t`We are checking the verification. Receiving starts once it is approved.`,
          canStart: false,
        }
      : status === "rejected" || status === "error"
        ? {
            label: t`Verification failed`,
            pixel: { shape: "filled", tone: "attention" },
            body: t`Start a new verification, or contact support@recommand.eu if it fails again.`,
            canStart: true,
          }
        : status === "opened" || status === "idVerificationRequested"
          ? {
              label: t`Waiting for the representative`,
              pixel: { shape: "half" },
              body: t`Open the link to verify yourself, or copy it for a director of ${company.name}.`,
              canStart: true,
            }
          : {
              label: t`Not started`,
              pixel: { shape: "outline" },
              body: t`Open the link to verify yourself, or copy it for a director of ${company.name}.`,
              canStart: true,
            };

  const handleOpen = async () => {
    try {
      const { verificationUrl } = await createVerificationSession(teamId, company.id);
      window.location.href = verificationUrl;
    } catch (error) {
      toast.error(t`Failed to create verification session: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleCopy = async () => {
    try {
      const { verificationLogId } = await createVerificationSession(teamId, company.id);
      await navigator.clipboard.writeText(`${window.location.origin}/company-verification/${verificationLogId}/verify`);
      toast.success(t`Verification link copied`);
    } catch (error) {
      toast.error(t`Failed to copy the verification link: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return (
    <div className="flex flex-col gap-2 rounded-md bg-muted p-4">
      <div className="flex items-center justify-between gap-4">
        <span className="flex items-center gap-2">
          <StatusPixel {...state.pixel} />
          <span className="text-xs font-medium">{state.label}</span>
        </span>
        {company.verification && (
          <span className="shrink-0 text-micro text-muted-foreground">
            {t`started ${formatMoment(company.verification.startedAt, language)}`}
          </span>
        )}
      </div>
      <p className="text-[13px] leading-5 text-foreground/80">{state.body}</p>
      {state.canStart && (
        <div className="flex flex-wrap gap-2">
          <AsyncButton size="sm" onClick={handleOpen}>
            {t`Open verification link`}
          </AsyncButton>
          <AsyncButton size="sm" variant="outline" onClick={handleCopy}>
            {t`Copy link`}
          </AsyncButton>
        </div>
      )}
    </div>
  );
}
