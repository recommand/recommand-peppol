import { rc } from "@recommand/lib/client";
import type { Companies } from "@peppol/api/companies";
import { useEffect, useState, useCallback, useRef } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { useUser } from "@core/hooks/user";
import { Button, ButtonLink } from "@core/components/ui/button";
import { StatusLabel, StatusPixel } from "@core/components/ui/status-pixel";
import { StatusMessage } from "@recommand/components/status-feedback";
import { AlertCircle, Loader2 } from "lucide-react";
import {
    StatusNote,
    StatusRow,
    StatusRows,
    SupportLink,
    VerificationStatusCard,
    VerificationStatusPage,
    formatPeppolIdentifier,
} from "@peppol/components/company-verification/layout";
import { useTranslation } from "@core/hooks/use-translation";
import { WithdrawnNotice } from "../verify/withdrawn-notice";
import { ContinueVerificationButton } from "./continue-verification-button";
import { AutomaticReturn, ReturnToAppButton } from "./return-to-app";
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
    peppolIdentifiers?: { scheme: string; identifier: string }[];
    mandateSigned?: boolean;
    returnUrl?: string | null;
};

function DashboardLink() {
    const user = useUser();
    const { t } = useTranslation();
    if (!user) return null;
    return (
        <div className="flex">
            <ButtonLink variant="outline" size="sm" render={<Link to="/companies" />}>
                {t`Go to companies`}
            </ButtonLink>
        </div>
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
                peppolIdentifiers?: { scheme: string; identifier: string }[];
                mandateSigned?: boolean;
                returnUrl?: string | null;
                branding?: PublicBranding | null;
            };

            const status = data.status;

            if (!(FINAL_STATUSES as readonly string[]).includes(status) && !(POLLING_STATUSES as readonly string[]).includes(status)) {
                navigate(`/company-verification/${companyVerificationLogId}/verify`, { replace: true });
                return;
            }

            setBranding((current) => (current === undefined ? data.branding ?? null : current));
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
            <VerificationStatusPage>
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" />
                    {t`Loading verification status...`}
                </div>
            </VerificationStatusPage>
        );
    }

    if (loadError || !statusData) {
        return (
            <VerificationStatusPage>
                <VerificationStatusCard
                    state="attention"
                    title={t`Status unavailable`}
                    description={loadError || t`Verification status could not be loaded.`}
                />
            </VerificationStatusPage>
        );
    }

    if (statusData.withdrawn) {
        return <WithdrawnNotice companyName={statusData.companyName} branding={branding ?? null} />;
    }

    const followUp = statusData.followUp ?? null;
    const { companyName, companyId } = statusData;
    // Where the team that started the verification asked to have the representative
    // returned to. Only a session's own outcome returns anyone, not an old link.
    const returnTo = statusData.returnUrl && companyVerificationLogId
        ? { returnUrl: statusData.returnUrl, verificationId: companyVerificationLogId }
        : null;

    if (followUp === "companyVerified") {
        return (
            <VerificationStatusPage eyebrow={companyName} branding={branding ?? null}>
                <VerificationStatusCard
                    state="success"
                    title={t`Company already verified`}
                    description={t`This link belongs to an earlier verification attempt. ${companyName} has since been verified, so there is nothing left to do here.`}
                >
                    <DashboardLink />
                </VerificationStatusCard>
            </VerificationStatusPage>
        );
    }

    // The link of an earlier attempt. How that attempt ended no longer matters; what
    // the visitor needs is the way on to the company's verification as it stands.
    if (companyVerificationLogId && (followUp === "continue" || followUp === "startNew")) {
        return (
            <VerificationStatusPage eyebrow={companyName} branding={branding ?? null}>
                <VerificationStatusCard
                    state="info"
                    title={t`This link is no longer active`}
                    description={followUp === "continue"
                        ? t`This link belongs to an earlier verification attempt for ${companyName}. A newer verification is already in progress: continue there to complete it.`
                        : t`This link belongs to an earlier verification attempt for ${companyName}. The company is not verified yet: start a new verification to continue.`}
                >
                    <ContinueVerificationButton companyVerificationLogId={companyVerificationLogId} followUp={followUp} />
                    <DashboardLink />
                </VerificationStatusCard>
            </VerificationStatusPage>
        );
    }

    const polling = (
        <p className="flex items-center gap-2 text-micro text-muted-foreground">
            <StatusPixel shape="half" />
            {t`Checking status every few seconds...`}
        </p>
    );

    if (statusData.status === "idVerificationRequested") {
        return (
            <VerificationStatusPage eyebrow={companyName} branding={branding ?? null}>
                <VerificationStatusCard
                    state="progress"
                    title={t`Verification in progress`}
                    description={t`Your identity verification for ${companyName} is being processed. This page will update automatically.`}
                >
                    {polling}
                    {restartError && <StatusMessage tone="error" icon={AlertCircle} description={restartError} />}
                    <div className="flex flex-col items-start gap-2 border-t pt-4">
                        <p className="text-[13px] leading-[18px] text-foreground/80">{t`Did not complete the identity check?`}</p>
                        <Button variant="outline" size="sm" onClick={handleRestart} disabled={isRestarting}>
                            {isRestarting && <Loader2 className="animate-spin" />}
                            {isRestarting ? t`Restarting...` : t`Restart identity verification`}
                        </Button>
                    </div>
                    <DashboardLink />
                </VerificationStatusCard>
            </VerificationStatusPage>
        );
    }

    if (statusData.status === "inReview") {
        if (statusData.activationPending) {
            return (
                <VerificationStatusPage eyebrow={companyName} branding={branding ?? null}>
                    <VerificationStatusCard
                        state="progress"
                        title={t`Company activation in progress`}
                        description={t`Your identity has been verified. We are completing your company's network registration. This page will update automatically when activation is complete.`}
                    >
                        <StatusRows>
                            <StatusRow label={<StepLabel shape="filled">{t`Identity verified`}</StepLabel>} status={<StepStatus>{t`Done`}</StepStatus>} />
                            {statusData.mandateSigned && (
                                <StatusRow label={<StepLabel shape="filled">{t`Mandate signed`}</StepLabel>} status={<StepStatus>{t`Done`}</StepStatus>} />
                            )}
                            <StatusRow label={<StepLabel shape="half">{t`Peppol network registration`}</StepLabel>} status={<StepStatus>{t`In progress`}</StepStatus>} />
                        </StatusRows>
                        {polling}
                        {returnTo && <ReturnToAppButton {...returnTo} status="inReview" returnsAutomatically={false} />}
                        <DashboardLink />
                    </VerificationStatusCard>
                </VerificationStatusPage>
            );
        }

        return (
            <VerificationStatusPage eyebrow={companyName} branding={branding ?? null}>
                <VerificationStatusCard
                    state="progress"
                    title={t`Verification under review`}
                    description={statusData.supportReviewPending
                        ? t`Your request is being processed by our support team. You will receive a message when there is an update.`
                        : t`Your identity verification for ${companyName} is being reviewed manually. This page will update automatically once the review is complete.`}
                >
                    <StatusNote>
                        {t`This may take some time. You can safely close this page and check back later. Questions?`} <SupportLink companyId={companyId} />
                    </StatusNote>
                    {returnTo && <ReturnToAppButton {...returnTo} status="inReview" returnsAutomatically={false} />}
                    <DashboardLink />
                </VerificationStatusCard>
            </VerificationStatusPage>
        );
    }

    if (statusData.status === "verified") {
        const identifiers = statusData.peppolIdentifiers ?? [];
        return (
            <VerificationStatusPage eyebrow={companyName} branding={branding ?? null}>
                <VerificationStatusCard
                    state="success"
                    title={t`Verification successful`}
                    description={returnTo
                        ? t`${companyName} has been successfully verified and is now active on the Peppol network.`
                        : t`${companyName} has been successfully verified and is now active on the Peppol network. You can close this page.`}
                >
                    {identifiers.length > 0 && (
                        <StatusRows>
                            {identifiers.map((identifier) => (
                                <StatusRow
                                    key={formatPeppolIdentifier(identifier)}
                                    mono
                                    label={formatPeppolIdentifier(identifier)}
                                    status={<StatusLabel tone="positive">{t`Active`}</StatusLabel>}
                                />
                            ))}
                        </StatusRows>
                    )}
                    {returnTo && (
                        <>
                            <StatusNote>
                                <AutomaticReturn {...returnTo} status="verified" />
                            </StatusNote>
                            <ReturnToAppButton {...returnTo} status="verified" returnsAutomatically />
                        </>
                    )}
                    <DashboardLink />
                </VerificationStatusCard>
            </VerificationStatusPage>
        );
    }

    if (statusData.status === "error") {
        return (
            <VerificationStatusPage eyebrow={companyName} branding={branding ?? null}>
                <VerificationStatusCard
                    state="attention"
                    title={t`Verification could not be completed`}
                    description={t`We could not complete the verification flow for ${companyName}.`}
                >
                    <StatusNote>
                        {statusData.errorMessage || (
                            <>
                                {t`Identity verification may have succeeded, but we could not activate this company on the Peppol network. Please contact`} <SupportLink companyId={companyId} /> {t`for assistance.`}
                            </>
                        )}
                        {returnTo && (
                            <>
                                {" "}
                                <AutomaticReturn {...returnTo} status="error" />
                            </>
                        )}
                    </StatusNote>
                    {returnTo && <ReturnToAppButton {...returnTo} status="error" returnsAutomatically />}
                    <DashboardLink />
                </VerificationStatusCard>
            </VerificationStatusPage>
        );
    }

    return (
        <VerificationStatusPage eyebrow={companyName} branding={branding ?? null}>
            <VerificationStatusCard
                state="attention"
                title={t`Verification rejected`}
                description={t`The identity verification for ${companyName} was not successful.`}
            >
                {companyVerificationLogId && followUp === "retry" ? (
                    <>
                        <StatusNote>
                            {statusData.errorMessage || t`Your identity could not be verified.`} {t`Questions?`} <SupportLink companyId={companyId} />
                        </StatusNote>
                        <ContinueVerificationButton companyVerificationLogId={companyVerificationLogId} followUp="retry" />
                        {/* No automatic return here: the representative may want to try again first. */}
                        {returnTo && <ReturnToAppButton {...returnTo} status="rejected" returnsAutomatically={false} />}
                    </>
                ) : (
                    <StatusNote>
                        {statusData.errorMessage || (
                            <>
                                {t`Your identity could not be verified. Please contact`} <SupportLink companyId={companyId} /> {t`for assistance.`}
                            </>
                        )}
                        {returnTo && (
                            <>
                                {" "}
                                <AutomaticReturn {...returnTo} status="rejected" />
                            </>
                        )}
                    </StatusNote>
                )}
                {returnTo && followUp !== "retry" && <ReturnToAppButton {...returnTo} status="rejected" returnsAutomatically />}
                <DashboardLink />
            </VerificationStatusCard>
        </VerificationStatusPage>
    );
}

function StepLabel({ shape, children }: { shape: "filled" | "half" | "outline"; children: React.ReactNode }) {
    return (
        <span className="flex items-center gap-2">
            <StatusPixel shape={shape} />
            {children}
        </span>
    );
}

function StepStatus({ children }: { children: React.ReactNode }) {
    return <span className="shrink-0 text-xs font-medium text-muted-foreground">{children}</span>;
}
