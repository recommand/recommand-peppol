import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import type { Company, CompanyFormData } from "@peppol/types/company";
import { defaultCompanyFormData } from "@peppol/types/company";
import { Step1Vat } from "./step-1-vat";
import { Step2Info } from "./step-2-info";
import { Step3Usage } from "./step-3-usage";
import { Step4Create } from "./step-4-create";
import { Step5Identifiers } from "./step-5-identifiers";
import { Step6Verification } from "./step-6-verification";
import { useTranslation } from "@core/hooks/use-translation";
import { isVerificationEnforced } from "@peppol/utils/playground";
import { StatusPixel } from "@core/components/ui/status-pixel";
import { Button } from "@core/components/ui/button";
import { cn } from "@core/lib/utils";
import { COUNTRIES } from "@peppol/utils/countries";
import { createRegionNames, regionDisplayName } from "@core/lib/regions";
import { getCompanyIdentifiers } from "@peppol/components/companies/company-data";

export type CreateCompanyWizardState = {
    /** The step shown, counted from 1. */
    step: number;
    totalSteps: number;
    stepTitle: string;
    /** The company once it is created, after the sending and receiving step. */
    company: Company | null;
    /** Whether the company has to be verified, so the flow ends with verification. */
    verificationRequired: boolean;
    /** Whether verification has to be done before the company can be used, rather than only asked for. */
    verificationEnforced: boolean;
    name: string;
    isSmpRecipient: boolean;
    /** Whether details have been entered that are lost when leaving, because the company is not created yet. */
    hasUnsavedChanges: boolean;
};

type CreateCompanyWizardProps = {
    teamId: string;
    verificationRequirements: "strict" | "trusted" | "lax" | null;
    /** Whether the team is on the Peppol test network, where French companies follow the team's verification level. */
    useTestNetwork: boolean;
    initialData?: Partial<CompanyFormData>;
    onComplete: (company: Company) => void;
    onCancel: () => void;
    /**
     * Leave out the cancel button on the first step, because the page offers to
     * set the company up later itself, and offer that when a company cannot be
     * created as entered. For onboarding, where a team can work without a
     * company of its own.
     */
    offerSetUpLater?: boolean;
    /** Follows the flow, for a page that shows where it stands next to it. */
    onStateChange?: (state: CreateCompanyWizardState) => void;
    /**
     * The search parameter that shows the step, counted from 1, such as `step`
     * for `?step=2`. The URL follows the flow; the details entered so far are
     * not in it, so a URL pointing at a later step starts at the first.
     */
    stepParam?: string;
};

type DisplayStep = {
    key: "vat" | "info" | "usage" | "identifiers" | "verification";
    title: string;
    /** The internal steps that belong to this display step. */
    internal: number[];
};

/**
 * Creates a company step by step: country and VAT, company information,
 * sending and receiving (which creates the company), its Peppol identifiers and,
 * when the team requires it, verification. Finished steps stay listed with a
 * summary, and can be opened again until the company is created.
 */
export function CreateCompanyWizard({ teamId, verificationRequirements, useTestNetwork, initialData, onComplete, onCancel, offerSetUpLater = false, onStateChange, stepParam }: CreateCompanyWizardProps) {
    const { t, language } = useTranslation();
    const [searchParams, setSearchParams] = useSearchParams();
    const regionNames = createRegionNames(language);
    const [step, setStep] = useState(1);
    // An initial country given as undefined leaves the country unchosen.
    const [formData, setFormData] = useState<CompanyFormData>({
        ...defaultCompanyFormData,
        ...initialData,
    });
    const [createdCompany, setCreatedCompany] = useState<Company | null>(null);
    const [verificationUrl, setVerificationUrl] = useState<string | null>(null);
    const [verificationLogId, setVerificationLogId] = useState<string | null>(null);
    const [identifierSummary, setIdentifierSummary] = useState<string | null>(null);
    const [isCreating, setIsCreating] = useState(false);

    const verificationEnforced = isVerificationEnforced({ verificationRequirements, country: createdCompany?.country ?? formData.country, useTestNetwork });
    const verificationRequired = verificationRequirements === "lax" || verificationEnforced;

    const displaySteps: DisplayStep[] = [
        { key: "vat", title: t`Country and VAT`, internal: [1] },
        { key: "info", title: t`Company information`, internal: [2] },
        { key: "usage", title: t`Sending and receiving`, internal: [3, 4] },
        { key: "identifiers", title: t`Peppol identifiers`, internal: [5] },
        ...(verificationRequired ? [{ key: "verification" as const, title: t`Verification`, internal: [6] }] : []),
    ];
    const currentIndex = Math.max(0, displaySteps.findIndex((displayStep) => displayStep.internal.includes(step)));

    const hasUnsavedChanges = !createdCompany && step > 1;
    const urlStep = stepParam ? searchParams.get(stepParam) : null;

    useEffect(() => {
        if (!stepParam) return;
        const shown = String(currentIndex + 1);
        if (urlStep === shown) return;
        setSearchParams(
            (previous) => {
                const next = new URLSearchParams(previous);
                next.set(stepParam, shown);
                return next;
            },
            { replace: true, preventScrollReset: true }
        );
    }, [stepParam, urlStep, currentIndex, setSearchParams]);

    useEffect(() => {
        onStateChange?.({
            step: currentIndex + 1,
            totalSteps: displaySteps.length,
            stepTitle: displaySteps[currentIndex]?.title ?? "",
            company: createdCompany,
            verificationRequired,
            verificationEnforced,
            name: createdCompany?.name ?? formData.name,
            isSmpRecipient: createdCompany?.isSmpRecipient ?? formData.isSmpRecipient,
            hasUnsavedChanges,
        });
    }, [currentIndex, displaySteps.length, createdCompany, verificationRequired, verificationEnforced, formData.name, formData.isSmpRecipient, hasUnsavedChanges]);

    const mergeData = (partial: Partial<CompanyFormData>) => {
        setFormData((prev) => ({ ...prev, ...partial }));
    };

    const loadIdentifierSummary = async (company: Company) => {
        try {
            const identifiers = await getCompanyIdentifiers(teamId, company.id);
            setIdentifierSummary(identifiers.map((identifier) => `${identifier.scheme}:${identifier.identifier}`).join(" · "));
        } catch {
            setIdentifierSummary(null);
        }
    };

    const afterIdentifiers = () => {
        if (verificationRequired) {
            loadIdentifierSummary(createdCompany!);
            setStep(6);
        } else {
            onComplete(createdCompany!);
        }
    };

    const countryInfo = COUNTRIES.find((entry) => entry.code === formData.country);
    const summaries: Record<DisplayStep["key"], string | null> = {
        vat: [
            countryInfo ? regionDisplayName(regionNames, countryInfo.code, countryInfo.name) : formData.country,
            formData.vatNumber ?? formData.enterpriseNumber,
        ].filter(Boolean).join(" · "),
        info: [formData.name, [formData.address, [formData.postalCode, formData.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")]
            .filter(Boolean)
            .join(" · "),
        usage: formData.isSmpRecipient ? t`Send and receive documents` : t`Send documents only`,
        identifiers: identifierSummary,
        verification: null,
    };

    const editTarget = (displayStep: DisplayStep): number | null => {
        if (displayStep.key === "identifiers") return step === 6 ? 5 : null;
        // While the company is being created the answer still moves the flow
        // on, so a step opened now would be closed again and its edits lost.
        if (createdCompany || isCreating) return null;
        return displayStep.internal[0];
    };

    const renderStep = (): ReactNode => {
        switch (step) {
            case 1:
                return (
                    <Step1Vat
                        teamId={teamId}
                        data={formData}
                        onNext={(data) => {
                            mergeData(data);
                            setStep(2);
                        }}
                        onCancel={onCancel}
                        offerSetUpLater={offerSetUpLater}
                    />
                );
            case 2:
                return (
                    <Step2Info
                        data={formData}
                        onNext={(data) => {
                            mergeData(data);
                            setStep(3);
                        }}
                        onBack={(data) => {
                            mergeData(data);
                            setStep(1);
                        }}
                    />
                );
            case 3:
                return (
                    <Step3Usage
                        isSmpRecipient={formData.isSmpRecipient}
                        onNext={(isSmpRecipient) => {
                            mergeData({ isSmpRecipient });
                            setStep(4);
                        }}
                        onBack={() => setStep(2)}
                    />
                );
            case 4:
                return (
                    <Step4Create
                        teamId={teamId}
                        data={formData}
                        onCreatingChange={setIsCreating}
                        onNext={(company, url, logId) => {
                            setCreatedCompany(company);
                            setVerificationUrl(url);
                            setVerificationLogId(logId);
                            setStep(5);
                        }}
                        onBack={() => setStep(3)}
                        onEdit={() => setStep(1)}
                        onSetUpLater={offerSetUpLater ? onCancel : undefined}
                    />
                );
            case 5:
                return createdCompany ? (
                    <Step5Identifiers
                        teamId={teamId}
                        company={createdCompany}
                        verificationRequirements={verificationRequirements}
                        useTestNetwork={useTestNetwork}
                        onNext={afterIdentifiers}
                    />
                ) : null;
            case 6:
                return createdCompany && verificationUrl && verificationLogId ? (
                    <Step6Verification
                        teamId={teamId}
                        company={createdCompany}
                        verificationUrl={verificationUrl}
                        verificationLogId={verificationLogId}
                        onComplete={onComplete}
                    />
                ) : null;
            default:
                return null;
        }
    };

    return (
        <ol className="flex flex-col rounded-lg border">
            {displaySteps.map((displayStep, index) => {
                const state = index < currentIndex ? "done" : index === currentIndex ? "current" : "upcoming";
                const number = String(index + 1).padStart(2, "0");
                const target = state === "done" ? editTarget(displayStep) : null;
                const summary = state === "done" ? summaries[displayStep.key] : null;
                return (
                    <li key={displayStep.key} className="border-b last:border-b-0">
                        <div className={cn("flex items-center gap-3 px-5", state === "current" ? "pt-5 pb-1" : "py-3")}>
                            <StatusPixel
                                size="lg"
                                shape={state === "done" ? "filled" : state === "current" ? "half" : "outline"}
                                className={cn(state === "upcoming" && "text-muted-foreground")}
                            />
                            <span className="text-xs text-muted-foreground tabular-nums">{number}</span>
                            <span
                                className={cn(
                                    "shrink-0 font-semibold sm:w-44",
                                    state === "current" ? "text-base" : "text-sm",
                                    state === "upcoming" && "font-normal text-muted-foreground"
                                )}
                            >
                                {displayStep.title}
                            </span>
                            {summary && <span className="hidden min-w-0 flex-1 truncate text-sm text-foreground/80 sm:block">{summary}</span>}
                            {target !== null && (
                                <Button type="button" variant="ghost" size="sm" className="-my-1 ml-auto" onClick={() => setStep(target)}>
                                    {t`Edit`}
                                </Button>
                            )}
                        </div>
                        {state === "current" && <div className="px-5 pt-3 pb-5">{renderStep()}</div>}
                    </li>
                );
            })}
        </ol>
    );
}
