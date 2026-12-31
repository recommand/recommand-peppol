import { RequirePermission } from "@core/components/no-access";
import { PageTemplate } from "@core/components/page-template";
import { CodeBlock } from "@core/components/code-block";
import { DetailSection } from "@core/components/detail-list";
import { Button } from "@core/components/ui/button";
import { StatusPixel } from "@core/components/ui/status-pixel";
import { toast } from "@core/components/ui/sonner";
import { useActiveTeam } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import { useUnsavedChanges } from "@core/hooks/use-unsaved-changes";
import { useTeamVerificationSettings } from "@peppol/components/companies/peppol-status";
import { CreateCompanyWizard, type CreateCompanyWizardState } from "@peppol/components/create-company-wizard";
import type { Company, CompanyFormData } from "@peppol/types/company";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";

/**
 * The request that creates the company as entered so far, with a placeholder for
 * what is still empty. Optional numbers are left out once the other one is given.
 */
function createCompanyRequestExample(draft: CompanyFormData | undefined): Record<string, string | boolean> {
  const value = (text: string | null | undefined) => text?.trim() || "…";
  const vatNumber = draft?.vatNumber?.trim();
  const enterpriseNumber = draft?.enterpriseNumber?.trim();
  return {
    name: value(draft?.name),
    address: value(draft?.address),
    postalCode: value(draft?.postalCode),
    city: value(draft?.city),
    country: draft?.country || "…",
    ...(vatNumber || !enterpriseNumber ? { vatNumber: value(vatNumber) } : {}),
    ...(enterpriseNumber
      ? { ...(draft?.enterpriseNumberScheme ? { enterpriseNumberScheme: draft.enterpriseNumberScheme } : {}), enterpriseNumber }
      : {}),
    isSmpRecipient: draft?.isSmpRecipient ?? false,
  };
}

type NextStep = { key: string; title: string; description: string; state: "done" | "current" | "upcoming" };

export default function Page() {
  return (
    <RequirePermission permission="exchange.companies.write">
      <AddCompanyPage />
    </RequirePermission>
  );
}

function AddCompanyPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const activeTeam = useActiveTeam();
  const settings = useTeamVerificationSettings();
  const [state, setState] = useState<CreateCompanyWizardState | null>(null);
  // The wizard keeps its step in the query string, so only leaving the page drops what was entered.
  const { prompt } = useUnsavedChanges(state?.hasUnsavedChanges ?? false, {
    shouldBlock: (current, next) => current.pathname !== next.pathname,
  });

  const company = state?.company ?? null;
  const onVerificationStep = Boolean(company && state?.verificationRequired && state.step === state.totalSteps);
  const description = state
    ? [t`Step ${state.step} of ${state.totalSteps}`, state.name || state.stepTitle].filter(Boolean).join(" · ")
    : undefined;

  const handleComplete = (created: Company) => {
    toast.success(t`Company created successfully`);
    navigate(`/companies/${created.id}`);
  };

  const nextSteps: NextStep[] = [
    {
      key: "created",
      title: t`Company created`,
      description: company
        ? state?.verificationRequired
          ? t`${company.id} · waiting for verification`
          : company.id
        : t`After the sending and receiving step`,
      state: company ? "done" : "upcoming",
    },
    ...(state?.verificationRequired
      ? [
          {
            key: "verified",
            title: t`Representative confirms`,
            description: t`ID check and mandate`,
            state: onVerificationStep ? ("current" as const) : ("upcoming" as const),
          },
        ]
      : []),
    ...((state?.isSmpRecipient ?? true)
      ? [
          {
            key: "registered",
            title: t`Registered on Peppol`,
            description: state?.verificationEnforced
              ? t`Published in the SMP once the company is verified`
              : t`Published in the SMP when the company is created`,
            state: company && !state?.verificationEnforced ? ("done" as const) : ("upcoming" as const),
          },
          {
            key: "receiving",
            title: t`Receiving`,
            description: t`Suppliers can send documents to the company on Peppol`,
            state: "upcoming" as const,
          },
        ]
      : [
          {
            key: "sending",
            title: t`Sending`,
            description: t`Send documents on behalf of the company through the API or the Console`,
            state: "upcoming" as const,
          },
        ]),
  ];

  const apiExample = onVerificationStep && company
    ? `POST /api/v1/companies/${company.id}/verify\n→ { "verificationUrl": "https://…" }`
    : `POST /api/v1/companies\n${JSON.stringify(createCompanyRequestExample(state?.draft), null, 2)}`;

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`Companies`, href: "/companies" }, { label: t`Add company` }]}
      description={description}
      controls={
        <Button variant="outline" onClick={() => navigate(company ? `/companies/${company.id}` : "/companies")}>
          {company ? t`Finish later` : t`Cancel`}
        </Button>
      }
    >
      <div className="grid gap-8 xl:grid-cols-[minmax(0,44rem)_minmax(0,1fr)]">
        <div className="min-w-0">
          {activeTeam && settings.isLoaded ? (
            <CreateCompanyWizard
              teamId={activeTeam.id}
              verificationRequirements={settings.verificationRequirements}
              useTestNetwork={settings.useTestNetwork}
              onComplete={handleComplete}
              onStateChange={setState}
              stepParam="step"
            />
          ) : (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
          )}
        </div>

        <aside className="flex min-w-0 flex-col gap-6 xl:max-w-md">
          <DetailSection title={t`What happens next`}>
            <ol className="flex flex-col">
              {nextSteps.map((step) => (
                <li key={step.key} className="flex gap-3 border-b py-3 last:border-b-0">
                  <div className="pt-1.5">
                    <StatusPixel
                      shape={step.state === "done" ? "filled" : step.state === "current" ? "half" : "outline"}
                      tone={step.key === "receiving" ? "positive" : "normal"}
                    />
                  </div>
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm">{step.title}</span>
                    <span className="text-xs text-muted-foreground">
                      {step.description}
                    </span>
                  </div>
                </li>
              ))}
            </ol>
          </DetailSection>

          <DetailSection title={t`Same step over the API`}>
            <CodeBlock code={apiExample} />
          </DetailSection>
        </aside>
      </div>
      {prompt}
    </PageTemplate>
  );
}
