import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import type { Company, CompanyFormData } from "@peppol/types/company";
import { defaultCompanyFormData } from "@peppol/types/company";
import { Step1Vat, type VatLookupDetails } from "./step-1-vat";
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
import { hasRequiredCompanyDetails } from "@peppol/components/company-form-fields";
import { defaultVatNumberIdentifier, derivedDefaultIdentifiers, enterpriseNumberIdentifierScheme } from "@peppol/utils/identifier-validation";
import { cleanEnterpriseNumber, cleanVatNumber } from "@peppol/utils/util";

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
    /** The details as they stand, including what is typed in the open step, for a page that mirrors them. */
    draft: CompanyFormData;
};

type CreateCompanyWizardProps = {
    teamId: string;
    verificationRequirements: "strict" | "trusted" | "lax" | null;
    /** Whether the team is on the Peppol test network, where French companies follow the team's verification level. */
    useTestNetwork: boolean;
    /** A playground never asks for verification, as it never reaches the Peppol network. */
    isPlayground?: boolean;
    initialData?: Partial<CompanyFormData>;
    onComplete: (company: Company) => void;
    /** Leaving the flow. Without it the first step has no cancel button, for a page that offers its own. */
    onCancel?: () => void;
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

type CompletableStep = "vat" | "info" | "usage";

/**
 * Whether the company gets a Peppol identifier from its numbers when it is created,
 * as the server derives them: the enterprise number under its scheme, the VAT number
 * under the country's VAT scheme, and identifiers the country builds from either. A
 * Belgian enterprise number is taken from the VAT number when it is left out.
 */
function getsDefaultIdentifier(data: CompanyFormData): boolean {
    const vatNumber = cleanVatNumber(data.vatNumber) || null;
    let enterpriseNumber = cleanEnterpriseNumber(data.enterpriseNumber) || null;
    if (!enterpriseNumber && vatNumber && data.country === "BE") {
        enterpriseNumber = vatNumber.replace(/^BE/, "");
    }
    const numbers = { vatNumber, enterpriseNumber };
    return Boolean(
        (enterpriseNumber && enterpriseNumberIdentifierScheme(data.country, data.enterpriseNumberScheme)) ||
            defaultVatNumberIdentifier(data.country, numbers) ||
            derivedDefaultIdentifiers(data.country, numbers).length > 0
    );
}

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
 * summary, and can be opened again until the company is created. A step opened
 * again does not undo the steps after it: they stay finished unless the change
 * makes them invalid, and Next goes on to the first step still to be done.
 */
export function CreateCompanyWizard({ teamId, verificationRequirements, useTestNetwork,
    isPlayground = false, initialData, onComplete, onCancel, offerSetUpLater = false, onStateChange, stepParam }: CreateCompanyWizardProps) {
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
    // The steps before the company is created that were finished and are still valid.
    const [completed, setCompleted] = useState<Record<CompletableStep, boolean>>({ vat: false, info: false, usage: false });
    const [lookedUpVatNumber, setLookedUpVatNumber] = useState<string | null>(null);
    // What is typed in the open step before it is confirmed, so a page can mirror it.
    const [stepDraft, setStepDraft] = useState<Partial<CompanyFormData>>({});
    // Why creating the company failed, shown in the step it was sent back to.
    const [createError, setCreateError] = useState<string | null>(null);

    const goToStep = (next: number) => {
        setStepDraft({});
        setStep(next);
    };

    const verificationEnforced = isVerificationEnforced({ isPlayground, verificationRequirements, country: createdCompany?.country ?? formData.country, useTestNetwork });
    const verificationRequired = !isPlayground && (verificationRequirements === "lax" || verificationEnforced);

    const displaySteps: DisplayStep[] = [
        { key: "vat", title: t`Country and VAT`, internal: [1] },
        { key: "info", title: t`Company information`, internal: [2] },
        { key: "usage", title: t`Sending and receiving`, internal: [3, 4] },
        { key: "identifiers", title: t`Peppol identifiers`, internal: [5] },
        ...(verificationRequired ? [{ key: "verification" as const, title: t`Verification`, internal: [6] }] : []),
    ];
    const currentIndex = Math.max(0, displaySteps.findIndex((displayStep) => displayStep.internal.includes(step)));

    const hasUnsavedChanges = !createdCompany && step > 1;
    const draft: CompanyFormData = { ...formData, ...stepDraft };
    const draftKey = JSON.stringify(draft);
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
            isSmpRecipient: createdCompany?.isSmpRecipient ?? draft.isSmpRecipient,
            hasUnsavedChanges,
            draft,
        });
    }, [currentIndex, displaySteps.length, createdCompany, verificationRequired, verificationEnforced, formData.name, hasUnsavedChanges, draftKey]);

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
            goToStep(6);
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

    const finishIdentity = (identity: Partial<CompanyFormData>, lookup: { vatNumber: string; details: VatLookupDetails } | null) => {
        const merged = { ...formData, ...identity, ...lookup?.details };
        // Details looked up for another VAT number replace the ones entered, so they are checked again.
        const detailsReplaced =
            lookup !== null &&
            (["name", "address", "postalCode", "city"] as const).some((key) => (formData[key] ?? "") !== (lookup.details[key] ?? ""));
        const infoDone = completed.info && !detailsReplaced && hasRequiredCompanyDetails(merged);
        if (lookup) setLookedUpVatNumber(lookup.vatNumber);
        setFormData(merged);
        setCompleted((previous) => ({ ...previous, vat: true, info: infoDone }));
        setCreateError(null);
        // Creating the company always waits for the sending and receiving step to be confirmed.
        goToStep(infoDone ? 3 : 2);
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
                        lookedUpVatNumber={lookedUpVatNumber}
                        onNext={finishIdentity}
                        onDraftChange={setStepDraft}
                        onCancel={onCancel}
                        offerSetUpLater={offerSetUpLater}
                        createError={createError}
                    />
                );
            case 2:
                return (
                    <Step2Info
                        data={formData}
                        createError={createError}
                        onNext={(data) => {
                            mergeData(data);
                            setCompleted((previous) => ({ ...previous, info: true }));
                            setCreateError(null);
                            goToStep(3);
                        }}
                        onBack={(data) => {
                            mergeData(data);
                            setCompleted((previous) => ({ ...previous, info: previous.info && hasRequiredCompanyDetails({ ...formData, ...data }) }));
                            goToStep(1);
                        }}
                        onDraftChange={setStepDraft}
                    />
                );
            case 3:
                return (
                    <Step3Usage
                        isSmpRecipient={formData.isSmpRecipient}
                        hasDefaultIdentifier={getsDefaultIdentifier(formData)}
                        onNext={(isSmpRecipient) => {
                            mergeData({ isSmpRecipient });
                            setCompleted((previous) => ({ ...previous, usage: true }));
                            goToStep(4);
                        }}
                        onBack={() => goToStep(2)}
                        onDraftChange={(isSmpRecipient) => setStepDraft({ isSmpRecipient })}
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
                            goToStep(5);
                        }}
                        onBack={() => goToStep(3)}
                        onEdit={(target, message) => {
                            setCreateError(message);
                            goToStep(target === "details" ? 2 : 1);
                        }}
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
                        isPlayground={isPlayground}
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
                // A step after the open one stays done when it was finished and is still valid.
                const finishedLater = index > currentIndex && !createdCompany && displayStep.key in completed && completed[displayStep.key as CompletableStep];
                const state = index < currentIndex || finishedLater ? "done" : index === currentIndex ? "current" : "upcoming";
                const number = String(index + 1).padStart(2, "0");
                // Only earlier steps open from here: a later one is reached with Next, so the open step is checked first.
                const target = state === "done" && index < currentIndex ? editTarget(displayStep) : null;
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
                                <Button type="button" variant="ghost" size="sm" className="-my-1 ml-auto" onClick={() => goToStep(target)}>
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
