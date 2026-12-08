import { rc } from "@recommand/lib/client";
import type { Companies } from "@peppol/api/companies";
import { useEffect, useRef, useState, useMemo } from "react";
import { Navigate, useParams } from "react-router-dom";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { Button } from "@core/components/ui/button";
import { Input } from "@core/components/ui/input";
import { Label } from "@core/components/ui/label";
import { Checkbox } from "@core/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@core/components/ui/card";
import { RadioGroup, RadioGroupItem } from "@core/components/ui/radio-group";
import { StatusHero, StatusMessage } from "@recommand/components/status-feedback";
import { Loader2, AlertCircle, ShieldCheck, XCircle, FileSignature, ScanFace, Landmark, CheckCircle2 } from "lucide-react";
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
    };
    isRepresentativeSelectionRequired: boolean;
    representatives: Representative[];
    nameWithoutRepresentatives: "unknown" | "typed";
    isRegisterUnavailable: boolean;
    isPlayground: boolean;
    isPaymentRequired: boolean;
    paymentStatus: string | null;
    isMandateRequired: boolean;
    mandateTitle: string | null;
    countryRequirements: VerificationCountryRequirements;
};

type VerificationStep = "payment" | "details" | "mandate";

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
    const showRepresentativeSelection = context?.isRepresentativeSelectionRequired && context.representatives.length > 0;
    // A listed representative picks their name. When the register lists nobody, the
    // identity check runs on an unknown name and is reviewed, or the representative
    // types their name, depending on the country.
    const noRepresentativesFound = !registerUnavailable && context?.isRepresentativeSelectionRequired && context.representatives.length === 0
        && context.nameWithoutRepresentatives === "unknown";
    const showNameInputs = !registerUnavailable && !showRepresentativeSelection && !noRepresentativesFound;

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
        !registerUnavailable &&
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
            <div className="min-h-svh flex items-center justify-center bg-muted/30">
                <div className="text-center space-y-4">
                    <Loader2 className="h-8 w-8 animate-spin mx-auto text-muted-foreground" />
                    <p className="text-sm text-muted-foreground">{t`Loading verification...`}</p>
                </div>
            </div>
        );
    }

    if (loadError || !context) {
        return (
            <div className="min-h-svh flex items-center justify-center bg-muted/30 px-4">
                <div className="w-full max-w-md">
                    <StatusHero
                        tone="error"
                        icon={AlertCircle}
                        title={t`Verification unavailable`}
                        description={loadError || t`Verification data could not be loaded.`}
                    />
                </div>
            </div>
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
            <div className="min-h-svh flex items-center justify-center bg-muted/30 px-4 py-12">
                <div className="w-full max-w-lg space-y-8">
                    <StatusHero
                        tone="info"
                        icon={ScanFace}
                        title={t`Complete the Identity Check`}
                        description={representativeName
                            ? t`The identity check for ${companyName} is ready for ${representativeName}. Only ${representativeName} can complete it.`
                            : t`The identity check for ${companyName} was started but not completed yet.`}
                    />

                    {restartError && (
                        <StatusMessage tone="error" icon={AlertCircle} description={restartError} />
                    )}

                    <div className="space-y-3">
                        <Button
                            onClick={handleRestart}
                            disabled={isRestarting}
                            className="w-full"
                            size="lg"
                        >
                            {isRestarting ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                                <ScanFace className="h-4 w-4" />
                            )}
                            {t`Start Identity Check`}
                        </Button>

                        {representativeName && (
                            <p className="text-center text-xs text-pretty text-muted-foreground">
                                {t`Should another representative complete it? Contact`} <a href={`mailto:support@recommand.eu?subject=Company Verification Assistance for ${context.company.id}`} className="underline underline-offset-4 hover:text-primary/80">support@recommand.eu</a>.
                            </p>
                        )}
                    </div>

                    <ForwardSection companyVerificationLogId={companyVerificationLogId!} />
                </div>
            </div>
        );
    }

    // Asking to verify a company again continues the session already under review.
    if (context.verificationLog.status === "inReview") {
        return (
            <div className="min-h-svh flex items-center justify-center bg-muted/30 px-4 py-12">
                <div className="w-full max-w-lg space-y-8">
                    <StatusHero
                        tone="info"
                        icon={ShieldCheck}
                        title={t`Verification Under Review`}
                        description={t`This may take some time. You can safely close this page and check back later.`}
                    />

                    {statusPageUrl && (
                        <Button
                            className="w-full"
                            size="lg"
                            onClick={() => {
                                window.location.href = statusPageUrl;
                            }}
                        >
                            {t`View Verification Status`}
                        </Button>
                    )}
                </div>
            </div>
        );
    }

    // A finished session has nothing left to fill in. Its status page says how it
    // ended and leads on to the company's verification as it stands.
    if (statusPageUrl && (context.verificationLog.status === "verified" || context.verificationLog.status === "rejected" || context.verificationLog.status === "error")) {
        return <Navigate to={statusPageUrl} replace />;
    }

    return (
        <div className="min-h-svh flex items-center justify-center bg-muted/30 px-4 py-12">
            <div className="w-full max-w-lg space-y-8">
                <div className="text-center space-y-2">
                    <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-primary/10 mb-2">
                        {step === "mandate" ? (
                            <FileSignature className="h-6 w-6 text-primary" />
                        ) : step === "payment" ? (
                            <Landmark className="h-6 w-6 text-primary" />
                        ) : (
                            <ShieldCheck className="h-6 w-6 text-primary" />
                        )}
                    </div>
                    <h1 className="text-2xl font-semibold tracking-tight">
                        {step === "mandate" ? t`Sign the mandate` : t`Company Verification`}
                    </h1>
                    <p className="text-sm text-muted-foreground max-w-sm mx-auto text-balance">
                        {step === "mandate" ? (
                            t`Sign the mandate that lets us act for ${companyName} on the Peppol network, then confirm your identity.`
                        ) : step === "payment" ? (
                            t`Confirm that you act for ${companyName} with a payment from its bank account, then verify your identity to activate this company on the Peppol network.`
                        ) : context.isPlayground ? (
                            t`Choose the simulated verification outcome for ${companyName} in this playground environment.`
                        ) : (
                            t`Verify your identity as a representative of ${companyName} to activate this company on the Peppol network.`
                        )}
                    </p>
                </div>

                {context.isPlayground ? (
                    <>
                        <Card>
                            <CardHeader>
                                <CardTitle className="text-base">{t`Simulate Verification Result`}</CardTitle>
                                <CardDescription>
                                    {t`This is a playground team, so identity verification is simulated. Choose whether the verification for ${companyName} should be accepted or rejected.`}
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="space-y-3">
                                <div className="grid gap-3 sm:grid-cols-2">
                                    <Button
                                        onClick={() => void handlePlaygroundSubmit("verified")}
                                        disabled={isSubmitting}
                                        className="w-full"
                                        size="lg"
                                    >
                                        {isSubmitting && submittingPlaygroundOutcome === "verified" ? (
                                            <>
                                                <Loader2 className="h-4 w-4 animate-spin" />
                                                {t`Accepting...`}
                                            </>
                                        ) : (
                                            <>
                                                <ShieldCheck className="h-4 w-4" />
                                                {t`Accept`}
                                            </>
                                        )}
                                    </Button>

                                    <Button
                                        onClick={() => void handlePlaygroundSubmit("rejected")}
                                        disabled={isSubmitting}
                                        className="w-full"
                                        size="lg"
                                        variant="destructive"
                                    >
                                        {isSubmitting && submittingPlaygroundOutcome === "rejected" ? (
                                            <>
                                                <Loader2 className="h-4 w-4 animate-spin" />
                                                {t`Rejecting...`}
                                            </>
                                        ) : (
                                            <>
                                                <XCircle className="h-4 w-4" />
                                                {t`Reject`}
                                            </>
                                        )}
                                    </Button>
                                </div>
                            </CardContent>
                        </Card>

                        {submitError && (
                            <StatusMessage tone="error" icon={AlertCircle} description={submitError} />
                        )}
                        <ForwardSection companyVerificationLogId={companyVerificationLogId!} />
                    </>
                ) : step === "payment" ? (
                    <>
                        <PaymentSection
                            companyVerificationLogId={companyVerificationLogId!}
                            companyName={companyName}
                            paymentStatus={context.paymentStatus}
                            isRefreshing={isRefreshingPayment}
                            onRefresh={() => void handleRefreshPayment()}
                            onContinue={() => setStep("details")}
                        />
                        <ForwardSection companyVerificationLogId={companyVerificationLogId!} />
                    </>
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
                        <CountrySpecificFields requirements={context.countryRequirements} value={countrySpecific} onChange={setCountrySpecific} />
                        {registerUnavailable ? (
                            <Card>
                                <CardHeader>
                                    <CardTitle className="text-base">{t`Representative Details`}</CardTitle>
                                    <CardDescription>
                                        {t`The company register cannot be reached right now, so we cannot check who represents this company. Please try again in a few minutes.`}
                                    </CardDescription>
                                </CardHeader>
                                <CardContent>
                                    <Button variant="outline" onClick={() => window.location.reload()}>
                                        {t`Try again`}
                                    </Button>
                                </CardContent>
                            </Card>
                        ) : noRepresentativesFound ? (
                            <Card>
                                <CardHeader>
                                    <CardTitle className="text-base">{t`Representative Details`}</CardTitle>
                                    <CardDescription>
                                        {t`No registered representatives could be found for this company in the CBE registry. You can still proceed with identity verification but your request will be manually reviewed.`}
                                    </CardDescription>
                                </CardHeader>
                            </Card>
                        ) : (
                            <Card>
                                <CardHeader>
                                    <CardTitle className="text-base">{t`Representative Details`}</CardTitle>
                                    <CardDescription>
                                        {showRepresentativeSelection
                                            ? t`Select your name from the list of registered representatives.`
                                            : t`Enter the name of the person authorised to represent this company.`
                                        }
                                    </CardDescription>
                                </CardHeader>
                                <CardContent className="space-y-4">
                                    {showRepresentativeSelection && (
                                        <>
                                        <RadioGroup
                                            value={selectedRepresentativeIndex ?? ""}
                                            onValueChange={(value) => setSelectedRepresentativeIndex(value)}
                                        >
                                            {context.representatives.map((rep, index) => (
                                                <label
                                                    key={index}
                                                    className="flex items-center gap-3 rounded-lg border p-3 cursor-pointer transition-colors hover:bg-muted/50 has-data-[state=checked]:border-primary has-data-[state=checked]:bg-primary/5"
                                                >
                                                    <RadioGroupItem value={String(index)} />
                                                    <div className="flex-1 min-w-0">
                                                        <p className="text-sm font-medium leading-none">
                                                            {rep.firstName} {rep.lastName}
                                                        </p>
                                                        {rep.function && (
                                                            <p className="text-xs text-muted-foreground mt-1">{rep.function}</p>
                                                        )}
                                                    </div>
                                                </label>
                                            ))}
                                        </RadioGroup>
                                        <p className="text-xs text-muted-foreground">
                                            {t`Is your name not on the list? Contact`} <a href={`mailto:support@recommand.eu?subject=Company Verification Assistance for ${context.company.id}`} className="underline underline-offset-4 hover:text-primary/80">support@recommand.eu</a>.
                                        </p>
                                        </>
                                    )}
                                    {showNameInputs && (
                                        <div className="grid gap-4 sm:grid-cols-2">
                                            <div className="space-y-2">
                                                <Label htmlFor="firstName">{t`First name`}</Label>
                                                <Input
                                                    id="firstName"
                                                    value={firstName}
                                                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFirstName(e.target.value)}
                                                    placeholder="John"
                                                />
                                            </div>
                                            <div className="space-y-2">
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
                                </CardContent>
                            </Card>
                        )}

                        <Card>
                            <CardContent className="pt-6 space-y-4">
                                <label className="flex items-start gap-3 cursor-pointer">
                                    <Checkbox
                                        checked={acceptTerms}
                                        onCheckedChange={(checked) => setAcceptTerms(checked === true)}
                                        className="mt-0.5"
                                    />
                                    <span className="text-sm leading-snug text-muted-foreground">
                                        {t`I accept the`}{" "}
                                        <a href="https://recommand.eu/en/legal/terms" target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-4 hover:text-primary/80">
                                            {t`terms and conditions`}
                                        </a>{" "}
                                        {t`of Recommand on behalf of ${companyName}.`}
                                    </span>
                                </label>

                                <label className="flex items-start gap-3 cursor-pointer">
                                    <Checkbox
                                        checked={confirmPermission}
                                        onCheckedChange={(checked) => setConfirmPermission(checked === true)}
                                        className="mt-0.5"
                                    />
                                    <span className="text-sm leading-snug text-muted-foreground">
                                        {t`I confirm that I am authorised to act on behalf of ${companyName} on the Peppol network.`}
                                    </span>
                                </label>
                            </CardContent>
                        </Card>

                        {submitError && (
                            <StatusMessage tone="error" icon={AlertCircle} description={submitError} />
                        )}

                        <Button
                            onClick={handleContinue}
                            disabled={!isFormComplete || isSubmitting}
                            className="w-full"
                            size="lg"
                        >
                            {isSubmitting ? (
                                <>
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                    {t`Verifying...`}
                                </>
                            ) : context.isMandateRequired ? (
                                <>
                                    <FileSignature className="h-4 w-4" />
                                    {t`Continue to the Mandate`}
                                </>
                            ) : (
                                <>
                                    <ShieldCheck className="h-4 w-4" />
                                    {t`Continue to Identity Verification`}
                                </>
                            )}
                        </Button>

                        <p className="text-xs text-center text-muted-foreground">
                            {context.isMandateRequired
                                ? t`You will read and sign the mandate for this company before your identity is checked.`
                                : t`You will be redirected to our verification partner to complete the identity check.`}
                        </p>
                        <ForwardSection companyVerificationLogId={companyVerificationLogId!} />
                    </>
                )}
            </div>
        </div>
    );
}
