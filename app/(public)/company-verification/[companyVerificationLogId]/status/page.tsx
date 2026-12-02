import { rc } from "@recommand/lib/client";
import type { Companies } from "@peppol/api/companies";
import { useEffect, useState, useCallback, useRef } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useUser } from "@core/hooks/user";
import { Button } from "@core/components/ui/button";
import { Card, CardContent } from "@core/components/ui/card";
import { StatusHero, StatusMessage } from "@recommand/components/status-feedback";
import { Loader2, AlertCircle, ShieldCheck, XCircle, RefreshCw, Clock, History } from "lucide-react";
import { useTranslation } from "@core/hooks/use-translation";
import { WithdrawnNotice } from "../verify/withdrawn-notice";
import { ContinueVerificationButton } from "./continue-verification-button";
import { AutomaticReturn, ReturnToAppButton } from "./return-to-app";
import { BrandedPage } from "@peppol/components/branded-page";
import type { PublicBranding } from "@peppol/lib/branding";

const client = rc<Companies>("v1");

const FINAL_STATUSES = ["verified", "rejected", "error"] as const;
const POLLING_STATUSES = ["idVerificationRequested", "inReview"] as const;
const POLL_INTERVAL = 5000;

type VerificationStatus = "opened" | "idVerificationRequested" | "inReview" | "verified" | "rejected" | "error";
type VerificationFollowUp = "companyVerified" | "continue" | "startNew" | "retry";

type StatusData = {
    status: VerificationStatus;
    errorMessage: string | null;
    companyName: string;
    companyId: string;
    withdrawn?: boolean;
    followUp?: VerificationFollowUp | null;
    activationPending?: boolean;
    supportReviewPending?: boolean;
    returnUrl?: string | null;
};

function DashboardLink() {
    const user = useUser();
    const { t } = useTranslation();
    if (!user) return null;
    return (
        <Button variant="outline" className="w-full" asChild>
            <Link to="/companies">{t`Go to Companies`}</Link>
        </Button>
    );
}

export default function Page() {
    const { t } = useTranslation();
    const { companyVerificationLogId } = useParams<{ companyVerificationLogId: string }>();
    const navigate = useNavigate();

    const [statusData, setStatusData] = useState<StatusData | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [isRestarting, setIsRestarting] = useState(false);
    const [restartError, setRestartError] = useState<string | null>(null);
    // Kept from the first answer: every poll signs the logo URL anew, which would
    // otherwise reload the logo each time.
    const [branding, setBranding] = useState<PublicBranding | null | undefined>(undefined);
    const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

    const fetchStatus = useCallback(async () => {
        if (!companyVerificationLogId) return;

        try {
            const response = await client["companies"]["verification"][":companyVerificationLogId"]["status"].$get({
                param: { companyVerificationLogId },
            });
            const json = await response.json();
            if (!json.success) {
                setLoadError(stringifyActionFailure(json.errors));
                setIsLoading(false);
                return;
            }

            const data = json as unknown as {
                success: true;
                status: VerificationStatus;
                errorMessage: string | null;
                companyName: string;
                companyId: string;
                withdrawn?: boolean;
                followUp?: VerificationFollowUp | null;
                activationPending?: boolean;
                supportReviewPending?: boolean;
                returnUrl?: string | null;
                branding?: PublicBranding | null;
            };

            setBranding((current) => (current === undefined ? data.branding ?? null : current));

            const status = data.status;

            if (!(FINAL_STATUSES as readonly string[]).includes(status) && !(POLLING_STATUSES as readonly string[]).includes(status)) {
                navigate(`/company-verification/${companyVerificationLogId}/verify`, { replace: true });
                return;
            }

            setStatusData({ ...data, status });
            setIsLoading(false);

            if ((FINAL_STATUSES as readonly string[]).includes(status) && intervalRef.current) {
                clearInterval(intervalRef.current);
                intervalRef.current = null;
            }
        } catch {
            setLoadError(t`Failed to load verification status. Please try again.`);
            setIsLoading(false);
        }
    }, [companyVerificationLogId, navigate, t]);

    const handleRestart = useCallback(async () => {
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
    }, [companyVerificationLogId, t]);

    useEffect(() => {
        if (!companyVerificationLogId) return;

        fetchStatus();

        intervalRef.current = setInterval(fetchStatus, POLL_INTERVAL);

        return () => {
            if (intervalRef.current) {
                clearInterval(intervalRef.current);
                intervalRef.current = null;
            }
        };
    }, [companyVerificationLogId, fetchStatus]);

    if (isLoading) {
        return (
            <BrandedPage branding={null}>
                <div className="text-center space-y-4">
                    <Loader2 className="h-8 w-8 animate-spin mx-auto text-muted-foreground" />
                    <p className="text-sm text-muted-foreground">{t`Loading verification status...`}</p>
                </div>
            </BrandedPage>
        );
    }

    if (loadError || !statusData) {
        return (
            <BrandedPage branding={null} className="px-4">
                <div className="w-full max-w-md">
                    <StatusHero
                        tone="error"
                        icon={AlertCircle}
                        title={t`Status unavailable`}
                        description={loadError || t`Verification status could not be loaded.`}
                    />
                </div>
            </BrandedPage>
        );
    }

    if (statusData.withdrawn) {
        return <WithdrawnNotice companyName={statusData.companyName} branding={branding ?? null} />;
    }

    const followUp = statusData.followUp ?? null;
    const returnUrl = statusData.returnUrl ?? null;

    if (followUp === "companyVerified") {
        return (
            <BrandedPage branding={branding} className="px-4 py-12">
                <div className="w-full max-w-lg space-y-8">
                    <StatusHero
                        tone="success"
                        icon={ShieldCheck}
                        title={t`Company Already Verified`}
                        description={t`This link belongs to an earlier verification attempt. ${statusData.companyName} has since been verified, so there is nothing left to do here.`}
                    />

                    <DashboardLink />
                </div>
            </BrandedPage>
        );
    }

    // The link of an earlier attempt. How that attempt ended no longer matters; what
    // the visitor needs is the way on to the company's verification as it stands.
    if (companyVerificationLogId && (followUp === "continue" || followUp === "startNew")) {
        return (
            <BrandedPage branding={branding} className="px-4 py-12">
                <div className="w-full max-w-lg space-y-8">
                    <StatusHero
                        tone="info"
                        icon={History}
                        title={t`This Link Is No Longer Active`}
                        description={followUp === "continue"
                            ? t`This link belongs to an earlier verification attempt for ${statusData.companyName}. A newer verification is already in progress: continue there to complete it.`
                            : t`This link belongs to an earlier verification attempt for ${statusData.companyName}. The company is not verified yet: start a new verification to continue.`}
                    />

                    <ContinueVerificationButton companyVerificationLogId={companyVerificationLogId} followUp={followUp} />

                    <DashboardLink />
                </div>
            </BrandedPage>
        );
    }

    if (statusData.status === "idVerificationRequested") {
        return (
            <BrandedPage branding={branding} className="px-4 py-12">
                <div className="w-full max-w-lg space-y-8">
                    <StatusHero
                        tone="info"
                        icon={Loader2}
                        iconClassName="animate-spin"
                        title={t`Verification in Progress`}
                        description={t`Your identity verification for ${statusData.companyName} is being processed. This page will update automatically.`}
                    />

                    <Card>
                        <CardContent className="pt-6">
                            <div className="flex items-center gap-3">
                                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground shrink-0" />
                                <div>
                                    <p className="text-sm font-medium">{t`Awaiting verification result`}</p>
                                    <p className="text-xs text-muted-foreground">{t`Checking status every few seconds...`}</p>
                                </div>
                            </div>
                        </CardContent>
                    </Card>

                    {restartError && (
                        <StatusMessage tone="error" icon={AlertCircle} description={restartError} />
                    )}

                    <div className="text-center space-y-2">
                        <p className="text-xs text-muted-foreground">{t`Did not complete the identity check?`}</p>
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={handleRestart}
                            disabled={isRestarting}
                        >
                            {isRestarting ? (
                                <>
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                    {t`Restarting...`}
                                </>
                            ) : (
                                <>
                                    <RefreshCw className="h-4 w-4" />
                                    {t`Restart identity verification`}
                                </>
                            )}
                        </Button>
                    </div>

                    <DashboardLink />
                </div>
            </BrandedPage>
        );
    }

    if (statusData.status === "inReview") {
        return (
            <BrandedPage branding={branding} className="px-4 py-12">
                <div className="w-full max-w-lg space-y-8">
                    <StatusHero
                        tone="info"
                        icon={Clock}
                        title={statusData.activationPending ? t`Company activation in progress` : t`Verification Under Review`}
                        description={statusData.supportReviewPending
                            ? t`Your request is being processed by our support team. You will receive a message when there is an update.`
                            : statusData.activationPending
                            ? t`Your identity has been verified. We are completing your company's network registration. This page will update automatically when activation is complete.`
                            : t`Your identity verification for ${statusData.companyName} is being reviewed manually. This page will update automatically once the review is complete.`}
                    />

                    <Card>
                        <CardContent className="pt-6">
                            <div className="flex items-center gap-3">
                                <Clock className="h-5 w-5 text-muted-foreground shrink-0" />
                                <div>
                                    <p className="text-sm font-medium">{statusData.activationPending ? t`Company activation in progress` : t`Manual review in progress`}</p>
                                    <p className="text-xs text-muted-foreground">{t`This may take some time. You can safely close this page and check back later.`}</p>
                                </div>
                            </div>
                        </CardContent>
                    </Card>

                    {returnUrl && companyVerificationLogId && (
                        <ReturnToAppButton returnUrl={returnUrl} verificationId={companyVerificationLogId} status="inReview" returnsAutomatically={false} />
                    )}

                    <DashboardLink />
                </div>
            </BrandedPage>
        );
    }

    if (statusData.status === "verified") {
        return (
            <BrandedPage branding={branding} className="px-4 py-12">
                <div className="w-full max-w-lg space-y-8">
                    <StatusHero
                        tone="success"
                        icon={ShieldCheck}
                        title={t`Verification Successful`}
                        description={t`${statusData.companyName} has been successfully verified and is now active on the Peppol network.`}
                    />

                    {returnUrl && companyVerificationLogId ? (
                        <>
                            <StatusMessage tone="success" icon={ShieldCheck}>
                                <div className="space-y-1.5 text-sm text-pretty text-muted-foreground">
                                    <p>{t`Identity verification completed successfully.`}</p>
                                    <p><AutomaticReturn returnUrl={returnUrl} verificationId={companyVerificationLogId} status="verified" /></p>
                                </div>
                            </StatusMessage>
                            <ReturnToAppButton returnUrl={returnUrl} verificationId={companyVerificationLogId} status="verified" returnsAutomatically />
                        </>
                    ) : (
                        <StatusMessage
                            tone="success"
                            icon={ShieldCheck}
                            description={t`Identity verification completed successfully. You can close this page.`}
                        />
                    )}

                    <DashboardLink />
                </div>
            </BrandedPage>
        );
    }

    if (statusData.status === "error") {
        return (
            <BrandedPage branding={branding} className="px-4 py-12">
                <div className="w-full max-w-lg space-y-8">
                    <StatusHero
                        tone="error"
                        icon={AlertCircle}
                        title={t`Verification Could Not Be Completed`}
                        description={t`We could not complete the verification flow for ${statusData.companyName}.`}
                    />

                    <StatusMessage tone="error" icon={AlertCircle}>
                        <div className="space-y-1.5 text-sm text-pretty text-muted-foreground">
                            <p>{statusData.errorMessage || t`Identity verification may have succeeded, but we could not activate this company on the Peppol network. Please contact support@recommand.eu for assistance.`}</p>
                            {returnUrl && companyVerificationLogId && (
                                <p><AutomaticReturn returnUrl={returnUrl} verificationId={companyVerificationLogId} status="error" /></p>
                            )}
                        </div>
                    </StatusMessage>

                    {returnUrl && companyVerificationLogId && (
                        <ReturnToAppButton returnUrl={returnUrl} verificationId={companyVerificationLogId} status="error" returnsAutomatically />
                    )}

                    <DashboardLink />
                </div>
            </BrandedPage>
        );
    }

    return (
        <BrandedPage branding={branding} className="px-4 py-12">
            <div className="w-full max-w-lg space-y-8">
                <StatusHero
                    tone="error"
                    icon={XCircle}
                    title={t`Verification Rejected`}
                    description={t`The identity verification for ${statusData.companyName} was not successful.`}
                />

                {companyVerificationLogId && followUp === "retry" ? (
                    <>
                        <StatusMessage tone="error" icon={XCircle} description={statusData.errorMessage || t`Your identity could not be verified.`} />

                        <div className="space-y-3">
                            <ContinueVerificationButton companyVerificationLogId={companyVerificationLogId} followUp="retry" />
                            {/* No automatic return here: the representative may want to try again first. */}
                            {returnUrl && (
                                <ReturnToAppButton returnUrl={returnUrl} verificationId={companyVerificationLogId} status="rejected" returnsAutomatically={false} />
                            )}
                            <p className="text-center text-xs text-pretty text-muted-foreground">
                                {t`Questions? Contact`} <a href={`mailto:support@recommand.eu?subject=Company Verification Assistance for ${statusData.companyId}`} className="underline underline-offset-4 hover:text-primary/80">support@recommand.eu</a>.
                            </p>
                        </div>
                    </>
                ) : (
                    <StatusMessage tone="error" icon={XCircle}>
                        <div className="space-y-1.5 text-sm text-pretty text-muted-foreground">
                            <p>
                                {statusData.errorMessage || (
                                    <>
                                        {t`Your identity could not be verified. Please contact`} <a href={`mailto:support@recommand.eu?subject=Company Verification Assistance for ${statusData.companyId}`} className="underline underline-offset-4 hover:text-primary/80">support@recommand.eu</a> {t`for assistance.`}
                                    </>
                                )}
                            </p>
                            {returnUrl && companyVerificationLogId && (
                                <p><AutomaticReturn returnUrl={returnUrl} verificationId={companyVerificationLogId} status="rejected" /></p>
                            )}
                        </div>
                    </StatusMessage>
                )}

                {returnUrl && companyVerificationLogId && followUp !== "retry" && (
                    <ReturnToAppButton returnUrl={returnUrl} verificationId={companyVerificationLogId} status="rejected" returnsAutomatically />
                )}

                <DashboardLink />
            </div>
        </BrandedPage>
    );
}
