import { rc } from "@recommand/lib/client";
import type { Companies } from "@peppol/api/companies";
import { useEffect, useRef, useState, useMemo } from "react";
import { Navigate, useParams } from "react-router-dom";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { Button } from "@core/components/ui/button";
import { Input } from "@core/components/ui/input";
import { Label } from "@core/components/ui/label";
import { Checkbox } from "@core/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@core/components/ui/radio-group";
import { StatusMessage } from "@recommand/components/status-feedback";
import { Loader2, AlertCircle, CheckCircle2, RefreshCw } from "lucide-react";
import { StatusPixel } from "@core/components/ui/status-pixel";
import { cn } from "@core/lib/utils";
import {
    FactRow,
    SectionLabel,
    SupportLink,
    VerificationHeading,
    VerificationLayout,
    VerificationStatusCard,
    VerificationStatusPage,
    VerificationSteps,
    formatPeppolIdentifier,
} from "@peppol/components/company-verification/layout";
import { ForwardSection } from "./forward-section";
import { MandateSection } from "./mandate-section";
import { PaymentSection } from "./payment-section";
import { WithdrawnNotice } from "./withdrawn-notice";
import { useTranslation } from "@core/hooks/use-translation";
import { CountrySpecificFields } from './country-specific-fields';
import { validateVerificationCountrySpecific, type VerificationCountrySpecific, type VerificationCountryRequirements } from '@peppol/types/verification-country-specific';

const client = rc<Companies>("v1");
const VERIFICATION_ALREADY_SUBMITTED_ERROR = "This verification has already been submitted.";

type Representative = {
    firstName: string;
    lastName: string;
    function: string;
};

type VerificationStatus = "opened" | "idVerificationRequested" | "inReview" | "verified" | "rejected" | "error";
type PlaygroundVerificationOutcome = "verified" | "rejected";

type VerificationContext = {
    verificationLog: {
        id: string;
        status: VerificationStatus;
        withdrawn: boolean;
        companyName: string | null;
        errorMessage: string | null;
        representativeName: string | null;
    };
    company: {
        id: string;
        name: string;
        enterpriseNumber: string | null;
        country: string;
        isSmpRecipient?: boolean;
    };
    requestedBy?: string | null;
    peppolIdentifiers?: { scheme: string; identifier: string }[];
    isRepresentativeSelectionRequired: boolean;
    representatives: Representative[];
    nameWithoutRepresentatives: "unknown" | "typed";
    isRegisterUnavailable: boolean;
    isCompanyNotInRegister: boolean;
    isPlayground: boolean;
    isPaymentRequired: boolean;
    paymentStatus: string | null;
    isMandateRequired: boolean;
    mandateTitle: string | null;
    countryRequirements: VerificationCountryRequirements;
};

type VerificationStep = "payment" | "details" | "mandate";

// The representatives sit all in one row when the column is wide enough for each
// name, and otherwise all under each other: never a row with one left over.
function representativeColumns(count: number) {
    switch (count) {
        case 2:
            return "@md:grid-cols-2";
        case 3:
            return "@xl:grid-cols-3";
        case 4:
            return "@2xl:grid-cols-4";
        default:
            return "";
    }
}

export default function Page() {
    const { t } = useTranslation();
    const { companyVerificationLogId } = useParams<{ companyVerificationLogId: string }>();

    const [context, setContext] = useState<VerificationContext | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [isRefreshingPayment, setIsRefreshingPayment] = useState(false);

    const [selectedRepresentativeIndex, setSelectedRepresentativeIndex] = useState<string | null>(null);
    const [firstName, setFirstName] = useState("");
    const [lastName, setLastName] = useState("");
    const [countrySpecific, setCountrySpecific] = useState<VerificationCountrySpecific | null>(null);
    const [acceptTerms, setAcceptTerms] = useState(false);
    const [confirmPermission, setConfirmPermission] = useState(false);

    const [step, setStep] = useState<VerificationStep>("details");
    // The context reloads when the language changes; the step is only chosen on the first load.
    const isStepChosen = useRef(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [submittingPlaygroundOutcome, setSubmittingPlaygroundOutcome] = useState<PlaygroundVerificationOutcome | null>(null);
    const [submitError, setSubmitError] = useState<string | null>(null);
    const [isRestarting, setIsRestarting] = useState(false);
    const [restartError, setRestartError] = useState<string | null>(null);

    // The register could not be read and the representative would be refused for it.
    const registerUnavailable = context?.isRegisterUnavailable === true;
    // The register answered that it does not list the company, so nobody can be checked.
    const companyNotInRegister = context?.isCompanyNotInRegister === true;
    const registerBlocks = registerUnavailable || companyNotInRegister;
    const showRepresentativeSelection = context?.isRepresentativeSelectionRequired && context.representatives.length > 0;
    // A listed representative picks their name. When the register lists nobody, the
    // identity check runs on an unknown name and is reviewed, or the representative
    // types their name, depending on the country.
    const noRepresentativesFound = !registerBlocks && context?.isRepresentativeSelectionRequired && context.representatives.length === 0
        && context.nameWithoutRepresentatives === "unknown";
    const showNameInputs = !registerBlocks && !showRepresentativeSelection && !noRepresentativesFound;

    const selectedRepresentative = useMemo(() => {
        if (!showRepresentativeSelection || selectedRepresentativeIndex === null) return null;
        return context?.representatives[parseInt(selectedRepresentativeIndex)] ?? null;
    }, [showRepresentativeSelection, selectedRepresentativeIndex, context?.representatives]);

    const effectiveFirstName = noRepresentativesFound
        ? "UNKNOWN"
        : showNameInputs
            ? firstName
            : (selectedRepresentative?.firstName ?? "");
    const effectiveLastName = noRepresentativesFound
        ? "UNKNOWN"
        : showNameInputs
            ? lastName
            : (selectedRepresentative?.lastName ?? "");

    const isFormComplete =
        !registerBlocks &&
        effectiveFirstName.trim() !== "" &&
        effectiveLastName.trim() !== "" &&
        acceptTerms &&
        confirmPermission &&
        (!context?.countryRequirements?.required || !!countrySpecific?.siret.trim());

    const statusPageUrl = companyVerificationLogId ? `/company-verification/${companyVerificationLogId}/status` : null;

    useEffect(() => {
        if (!companyVerificationLogId) return;

        const fetchContext = async () => {
            try {
                setIsLoading(true);
                setLoadError(null);
                const response = await client["companies"]["verification"][":companyVerificationLogId"]["context"].$get({
                    param: { companyVerificationLogId },
                });
                const json = await response.json();
                if (!json.success) {
                    setLoadError(stringifyActionFailure(json.errors));
                    return;
                }
                const loaded = json as unknown as VerificationContext & { success: true; errors: undefined };
                setContext(loaded);
                // A Dutch company pays from its bank account first, unless it already has.
                if (!isStepChosen.current) {
                    isStepChosen.current = true;
                    if (loaded.isPaymentRequired && loaded.paymentStatus !== "paid") {
                        setStep("payment");
                    }
                }
            } catch (error) {
                setLoadError(t`Failed to load verification data. Please try again.`);
            } finally {
                setIsLoading(false);
            }
        };

        fetchContext();
    }, [companyVerificationLogId, t]);

    // Asks again for the payment's state, which the context route takes from Mollie.
    const handleRefreshPayment = async () => {
        if (!companyVerificationLogId) return;
        try {
            setIsRefreshingPayment(true);
            const response = await client["companies"]["verification"][":companyVerificationLogId"]["context"].$get({
                param: { companyVerificationLogId },
            });
            const json = await response.json();
            if (json.success) {
                setContext(json as unknown as VerificationContext & { success: true; errors: undefined });
            }
        } catch {
            // The current state stays on screen; the representative can try again.
        } finally {
            setIsRefreshingPayment(false);
        }
    };

    const handlePlaygroundSubmit = async (outcome: PlaygroundVerificationOutcome) => {
        if (!companyVerificationLogId) return;

        try {
            setIsSubmitting(true);
            setSubmittingPlaygroundOutcome(outcome);
            setSubmitError(null);
            const response = await client["companies"]["verification"][":companyVerificationLogId"]["submit-playground-verification"].$post({
                param: { companyVerificationLogId },
                json: { outcome },
            });
            const json = await response.json();
            if (!json.success) {
                setSubmitError(stringifyActionFailure(json.errors));
                return;
            }
            window.location.href = `/company-verification/${companyVerificationLogId}/status`;
        } catch (error) {
            setSubmitError(t`An unexpected error occurred. Please try again.`);
        } finally {
            setIsSubmitting(false);
            setSubmittingPlaygroundOutcome(null);
        }
    };

    const handleContinue = () => {
        if (!isFormComplete) return;
        try {
            setCountrySpecific(validateVerificationCountrySpecific(context!.company, countrySpecific, context?.countryRequirements?.required));
        } catch (error) {
            setSubmitError(error instanceof Error ? error.message : t`Invalid verification details`);
            return;
        }

        // Companies filed with Arratech sign a mandate first; the identity check
        // they are sent to next is what signs it.
        if (context?.isMandateRequired) {
            setSubmitError(null);
            setStep("mandate");
            return;
        }

        void handleSubmit(false);
    };

    const handleSubmit = async (mandateAccepted: boolean) => {
        if (!companyVerificationLogId || context?.isPlayground) return;

        if (!isFormComplete) return;

        try {
            setIsSubmitting(true);
            setSubmitError(null);
            const response = await client["companies"]["verification"][":companyVerificationLogId"]["submit-identity-form"].$post({
                param: { companyVerificationLogId },
                json: {
                    firstName: effectiveFirstName,
                    lastName: effectiveLastName,
                    mandateAccepted,
                    countrySpecific,
                },
            });
            const json = await response.json();
            if (!json.success) {
                const errorMessage = stringifyActionFailure(json.errors);
                if (errorMessage === VERIFICATION_ALREADY_SUBMITTED_ERROR && statusPageUrl) {
                    window.location.href = statusPageUrl;
                    return;
                }
                setSubmitError(errorMessage);
                return;
            }
            if ("verificationUrl" in json) {
                window.location.href = json.verificationUrl as string;
            }
        } catch (error) {
            setSubmitError(t`An unexpected error occurred. Please try again.`);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleRestart = async () => {
        if (!companyVerificationLogId) return;

        try {
            setIsRestarting(true);
            setRestartError(null);
            const response = await client["companies"]["verification"][":companyVerificationLogId"]["restart-id-verification"].$post({
                param: { companyVerificationLogId },
            });
            const json = await response.json();
            if (!json.success) {
                setRestartError(stringifyActionFailure(json.errors));
                return;
            }
            if ("verificationUrl" in json) {
                window.location.href = json.verificationUrl as string;
            }
        } catch {
            setRestartError(t`An unexpected error occurred. Please try again.`);
        } finally {
            setIsRestarting(false);
        }
    };

    if (isLoading) {
        return (
            <VerificationLayout>
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" />
                    {t`Loading verification...`}
                </div>
            </VerificationLayout>
        );
    }

    if (loadError || !context) {
        return (
            <VerificationStatusPage>
                <VerificationStatusCard
                    state="attention"
                    title={t`Verification unavailable`}
                    description={loadError || t`Verification data could not be loaded.`}
                />
            </VerificationStatusPage>
        );
    }

    const companyName = context.company.name;

    if (context.verificationLog.withdrawn) {
        return <WithdrawnNotice companyName={companyName} />;
    }

    // The identity check was started but not completed. Opening the link again is
    // how the representative gets back to it, so the page says whose check it is
    // and leads straight into it.
    if (context.verificationLog.status === "idVerificationRequested") {
        const representativeName = context.verificationLog.representativeName;
        return (
            <VerificationStatusPage eyebrow={companyName}>
                <VerificationStatusCard
                    state="progress"
                    title={t`Complete the identity check`}
                    description={representativeName
                        ? t`The identity check for ${companyName} is ready for ${representativeName}. Only ${representativeName} can complete it.`
                        : t`The identity check for ${companyName} was started but not completed yet.`}
                >
                    {restartError && <StatusMessage tone="error" icon={AlertCircle} description={restartError} />}
                    <div className="flex">
                        <Button onClick={handleRestart} disabled={isRestarting} size="lg" className="font-semibold">
                            {isRestarting && <Loader2 className="animate-spin" />}
                            {t`Start identity check`}
                        </Button>
                    </div>
                    {representativeName && (
                        <p className="text-[13px] leading-[18px] text-pretty text-muted-foreground">
                            {t`Should another representative complete it? Contact`} <SupportLink companyId={context.company.id} />.
                        </p>
                    )}
                    <div className="border-t pt-4">
                        <ForwardSection companyVerificationLogId={companyVerificationLogId!} layout="aside" />
                    </div>
                </VerificationStatusCard>
            </VerificationStatusPage>
        );
    }

    // Asking to verify a company again continues the session already under review.
    if (context.verificationLog.status === "inReview") {
        return (
            <VerificationStatusPage eyebrow={companyName}>
                <VerificationStatusCard
                    state="progress"
                    title={t`Verification under review`}
                    description={t`This may take some time. You can safely close this page and check back later.`}
                >
                    {statusPageUrl && (
                        <div className="flex">
                            <Button size="lg" className="font-semibold" onClick={() => { window.location.href = statusPageUrl; }}>
                                {t`View verification status`}
                            </Button>
                        </div>
                    )}
                </VerificationStatusCard>
            </VerificationStatusPage>
        );
    }

    // A finished session has nothing left to fill in. Its status page says how it
    // ended and leads on to the company's verification as it stands.
    if (statusPageUrl && (context.verificationLog.status === "verified" || context.verificationLog.status === "rejected" || context.verificationLog.status === "error")) {
        return <Navigate to={statusPageUrl} replace />;
    }

    const steps: { id: VerificationStep | "identity"; label: string }[] = [
        ...(context.isPaymentRequired ? [{ id: "payment" as const, label: t`Bank payment` }] : []),
        { id: "details", label: t`Your details` },
        ...(context.isMandateRequired ? [{ id: "mandate" as const, label: t`Mandate` }] : []),
        { id: "identity", label: t`Identity check` },
    ];
    const currentStep = steps.findIndex((s) => s.id === step);

    const eyebrow = context.company.enterpriseNumber
        ? `${companyName} · ${context.company.country} ${context.company.enterpriseNumber}`
        : companyName;

    const representativeFunction = selectedRepresentative?.function;
    const representativeName = noRepresentativesFound ? null : `${effectiveFirstName} ${effectiveLastName}`.trim() || null;

    return (
        <VerificationLayout>
            <div className="flex flex-col items-start gap-8 lg:flex-row lg:gap-10 2xl:gap-16">
                <div className="flex w-full min-w-0 flex-1 flex-col gap-6 [@media(max-height:820px)]:gap-5">
                    <VerificationHeading
                        eyebrow={eyebrow}
                        title={step === "mandate" ? t`Sign the mandate` : t`Company verification`}
                        description={step === "mandate" ? (
                            t`Read the mandate you are about to sign on behalf of ${companyName}. It authorises us to send, receive and register electronic invoices for the company.`
                        ) : step === "payment" ? (
                            t`Confirm that you act for ${companyName} with a payment from its bank account, then verify your identity to activate this company on the Peppol network.`
                        ) : context.isPlayground ? (
                            t`Choose the simulated verification outcome for ${companyName} in this playground environment.`
                        ) : (
                            t`Verify your identity as a representative of ${companyName} to activate this company on the Peppol network.`
                        )}
                    />

                    {!context.isPlayground && <VerificationSteps steps={steps.map((s) => s.label)} current={currentStep} />}

                    {context.isPlayground ? (
                        <>
                            <div className="flex flex-col gap-2 rounded-lg border border-dashed border-input bg-muted p-5">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="rounded-sm border border-warning-line bg-warning-soft px-1.5 font-mono text-[11px] leading-4 tracking-[0.02em] text-warning-text uppercase">
                                        {t`Playground`}
                                    </span>
                                    <p className="text-base font-semibold text-foreground">{t`Simulate verification result`}</p>
                                </div>
                                <p className="text-sm text-pretty text-foreground/80">
                                    {t`This is a playground team, so identity verification is simulated. Choose whether the verification for ${companyName} should be accepted or rejected.`}
                                </p>
                            </div>
                            {submitError && <StatusMessage tone="error" icon={AlertCircle} description={submitError} />}
                            <div className="flex flex-wrap gap-2">
                                <Button onClick={() => void handlePlaygroundSubmit("verified")} disabled={isSubmitting} size="lg" className="font-semibold">
                                    {isSubmitting && submittingPlaygroundOutcome === "verified" && <Loader2 className="animate-spin" />}
                                    {isSubmitting && submittingPlaygroundOutcome === "verified" ? t`Accepting...` : t`Accept`}
                                </Button>
                                <Button onClick={() => void handlePlaygroundSubmit("rejected")} disabled={isSubmitting} size="lg" variant="destructive">
                                    {isSubmitting && submittingPlaygroundOutcome === "rejected" && <Loader2 className="animate-spin" />}
                                    {isSubmitting && submittingPlaygroundOutcome === "rejected" ? t`Rejecting...` : t`Reject`}
                                </Button>
                            </div>
                        </>
                    ) : step === "payment" ? (
                        <PaymentSection
                            companyVerificationLogId={companyVerificationLogId!}
                            companyName={companyName}
                            paymentStatus={context.paymentStatus}
                            isRefreshing={isRefreshingPayment}
                            onRefresh={() => void handleRefreshPayment()}
                            onContinue={() => setStep("details")}
                        />
                    ) : step === "mandate" ? (
                        <MandateSection
                            companyVerificationLogId={companyVerificationLogId!}
                            companyName={companyName}
                            mandateTitle={context.mandateTitle}
                            firstName={effectiveFirstName}
                            lastName={effectiveLastName}
                            countrySpecific={countrySpecific}
                            isSigning={isSubmitting}
                            signError={submitError}
                            onBack={() => setStep("details")}
                            onSign={() => void handleSubmit(true)}
                        />
                    ) : (
                        <>
                            {context.isPaymentRequired && context.paymentStatus === "paid" && (
                                <StatusMessage tone="success" icon={CheckCircle2} description={t`We received your payment.`} />
                            )}

                            <div className="flex flex-col gap-3">
                                <SectionLabel>{t`Representative details`}</SectionLabel>
                                {companyNotInRegister ? (
                                    <StatusMessage
                                        tone="warning"
                                        icon={AlertCircle}
                                        description={t`The company register does not list enterprise number ${context.company.enterpriseNumber} as an active company, so we cannot check who represents it. A new company is listed from its start date: open this page again once it has started. If it has already started, check that the enterprise number is correct.`}
                                    />
                                ) : registerUnavailable ? (
                                    <div className="flex flex-col items-start gap-3">
                                        <StatusMessage
                                            tone="warning"
                                            icon={AlertCircle}
                                            description={t`The company register cannot be reached right now, so we cannot check who represents this company. Please try again in a few minutes.`}
                                        />
                                        <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
                                            <RefreshCw />
                                            {t`Try again`}
                                        </Button>
                                    </div>
                                ) : noRepresentativesFound ? (
                                    <div className="flex items-start gap-2.5 rounded-md bg-muted px-4 py-3">
                                        <StatusPixel shape="outline" className="mt-[5px]" />
                                        <p className="text-[13px] leading-[18px] text-pretty text-foreground/80">
                                            {t`No registered representatives could be found for this company in the CBE registry. You can still proceed with identity verification but your request will be manually reviewed.`}
                                        </p>
                                    </div>
                                ) : (
                                    <>
                                        <p className="text-sm text-foreground/80">
                                            {showRepresentativeSelection
                                                ? t`Select your name from the list of registered representatives.`
                                                : t`Enter the name of the person authorised to represent this company.`}
                                        </p>
                                        {showRepresentativeSelection && (
                                            <>
                                                <div className="@container">
                                                <RadioGroup
                                                    className={cn("grid gap-2", representativeColumns(context.representatives.length))}
                                                    value={selectedRepresentativeIndex ?? ""}
                                                    onValueChange={(value) => setSelectedRepresentativeIndex(value)}
                                                >
                                                    {context.representatives.map((rep, index) => (
                                                        <label
                                                            key={index}
                                                            className="flex cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors hover:bg-accent has-data-checked:border-primary has-data-checked:bg-active has-data-checked:ring-[0.5px] has-data-checked:ring-primary"
                                                        >
                                                            <RadioGroupItem value={String(index)} className="mt-0.5" />
                                                            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                                                                <span className="text-sm font-semibold text-foreground">
                                                                    {rep.firstName} {rep.lastName}
                                                                </span>
                                                                {rep.function && <span className="text-[13px] leading-[18px] text-muted-foreground">{rep.function}</span>}
                                                            </span>
                                                        </label>
                                                    ))}
                                                </RadioGroup>
                                                </div>
                                                <p className="text-[13px] leading-[18px] text-muted-foreground">
                                                    {t`Is your name not on the list? Contact`} <SupportLink companyId={context.company.id} />.
                                                </p>
                                            </>
                                        )}
                                        {showNameInputs && (
                                            <div className="grid gap-4 sm:grid-cols-2">
                                                <div className="flex flex-col gap-2">
                                                    <Label htmlFor="firstName">{t`First name`}</Label>
                                                    <Input
                                                        id="firstName"
                                                        value={firstName}
                                                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFirstName(e.target.value)}
                                                        placeholder="John"
                                                    />
                                                </div>
                                                <div className="flex flex-col gap-2">
                                                    <Label htmlFor="lastName">{t`Last name`}</Label>
                                                    <Input
                                                        id="lastName"
                                                        value={lastName}
                                                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setLastName(e.target.value)}
                                                        placeholder="Doe"
                                                    />
                                                </div>
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>

                            <CountrySpecificFields requirements={context.countryRequirements} value={countrySpecific} onChange={setCountrySpecific} />

                            <div className="flex flex-col gap-3">
                                <label className="flex cursor-pointer items-start gap-2">
                                    <Checkbox
                                        checked={acceptTerms}
                                        onCheckedChange={(checked) => setAcceptTerms(checked === true)}
                                        className="mt-0.5"
                                    />
                                    <span className="text-[13px] leading-[18px] text-foreground/80">
                                        {t`I accept the`}{" "}
                                        <a href="https://recommand.eu/en/legal/terms" target="_blank" rel="noopener noreferrer" className="text-primary underline decoration-1 [text-underline-position:from-font] hover:text-primary/80">
                                            {t`terms and conditions`}
                                        </a>{" "}
                                        {t`of Recommand on behalf of ${companyName}.`}
                                    </span>
                                </label>
                                <label className="flex cursor-pointer items-start gap-2">
                                    <Checkbox
                                        checked={confirmPermission}
                                        onCheckedChange={(checked) => setConfirmPermission(checked === true)}
                                        className="mt-0.5"
                                    />
                                    <span className="text-[13px] leading-[18px] text-foreground/80">
                                        {t`I confirm that I am authorised to act on behalf of ${companyName} on the Peppol network.`}
                                    </span>
                                </label>
                            </div>

                            {submitError && <StatusMessage tone="error" icon={AlertCircle} description={submitError} />}

                            <div className="flex flex-col gap-2">
                                <div className="flex">
                                    <Button onClick={handleContinue} disabled={!isFormComplete || isSubmitting} size="lg" className="font-semibold">
                                        {isSubmitting && <Loader2 className="animate-spin" />}
                                        {isSubmitting
                                            ? t`Verifying...`
                                            : context.isMandateRequired
                                                ? t`Continue to the mandate`
                                                : t`Continue to identity verification`}
                                    </Button>
                                </div>
                                <p className="text-[13px] leading-[18px] text-muted-foreground">
                                    {context.isMandateRequired
                                        ? t`You will read and sign the mandate for this company before your identity is checked.`
                                        : t`You will be redirected to our verification partner to complete the identity check.`}
                                </p>
                            </div>
                        </>
                    )}
                </div>

                <aside className="flex w-full flex-col gap-6 rounded-lg bg-muted p-6 lg:w-[320px] lg:shrink-0 xl:w-[380px] [@media(max-height:820px)]:gap-5 [@media(max-height:820px)]:p-5">
                    {context.requestedBy && (
                        <>
                            <div className="flex flex-col gap-1.5">
                                <SectionLabel>{t`Requested by`}</SectionLabel>
                                <p className="text-base font-semibold text-foreground">{context.requestedBy}</p>
                                <p className="text-[13px] leading-[18px] text-foreground/80">
                                    {t`${context.requestedBy} connects ${companyName} to the Peppol network through Recommand. Nothing is activated until you complete this verification.`}
                                </p>
                            </div>
                            <div className="h-px bg-border" aria-hidden />
                        </>
                    )}

                    <div className="flex flex-col gap-2">
                        <SectionLabel>{t`What you confirm`}</SectionLabel>
                        <FactRow label={t`Company`} value={companyName} />
                        {context.company.enterpriseNumber && (
                            <FactRow label={t`Enterprise number`} value={context.company.enterpriseNumber} mono />
                        )}
                        {representativeName && (
                            <FactRow
                                label={t`Representative`}
                                value={representativeFunction ? `${representativeName} · ${representativeFunction}` : representativeName}
                            />
                        )}
                    </div>

                    {context.peppolIdentifiers && context.peppolIdentifiers.length > 0 && (
                        <div className="flex flex-col gap-1">
                            <SectionLabel>{t`Peppol IDs to activate`}</SectionLabel>
                            <div className="flex flex-col [&>*:not(:last-child)]:border-b">
                                {context.peppolIdentifiers.map((identifier) => (
                                    <div key={formatPeppolIdentifier(identifier)} className="flex items-center justify-between gap-3 py-2">
                                        <span className="min-w-0 font-mono text-xs leading-[18px] break-all text-foreground">
                                            {formatPeppolIdentifier(identifier)}
                                        </span>
                                        <span className="shrink-0 text-table-head text-muted-foreground uppercase">
                                            {context.company.isSmpRecipient === false ? t`Send` : t`Receive + send`}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    <div className="h-px bg-border" aria-hidden />

                    <ForwardSection companyVerificationLogId={companyVerificationLogId!} layout="aside" />
                </aside>
            </div>
        </VerificationLayout>
    );
}
