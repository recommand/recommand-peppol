import { useEffect } from "react";
import { ButtonLink } from "@core/components/ui/button";
import { ArrowRight, ExternalLink } from "lucide-react";
import { useTranslation } from "@core/hooks/use-translation";
import { returnUrlHost, returnUrlWithOutcome, type ReturnStatus } from "@peppol/lib/return-url";

const REDIRECT_SECONDS = 5;

// Sends the representative back to the app of the team that started the
// verification, at the return URL it passed, with the outcome added to it. The host
// is always shown, so they see where they are going before they leave.

type ReturnTarget = {
    returnUrl: string;
    verificationId: string;
    status: ReturnStatus;
};

/**
 * Sends the representative back on their own after a few seconds, long enough to
 * read the outcome. It renders the sentence that says so, to be placed in the
 * page's outcome message. There is no way to stay: the team asked for them to come
 * back.
 */
export function AutomaticReturn({ returnUrl, verificationId, status }: ReturnTarget) {
    const { t } = useTranslation();
    const target = returnUrlWithOutcome(returnUrl, { verificationId, status });

    useEffect(() => {
        const timeout = setTimeout(() => window.location.assign(target), REDIRECT_SECONDS * 1000);
        return () => clearTimeout(timeout);
    }, [target]);

    return <>{t`You will be returned to ${returnUrlHost(returnUrl)} in a few seconds.`}</>;
}

/**
 * A button back to the team's app. Next to the automatic return it reads "Return now";
 * on its own, while the session is under review or when the representative can
 * still try again here, it names the host.
 */
export function ReturnToAppButton({
    returnUrl,
    verificationId,
    status,
    returnsAutomatically,
}: ReturnTarget & { returnsAutomatically: boolean }) {
    const { t } = useTranslation();
    const target = returnUrlWithOutcome(returnUrl, { verificationId, status });

    return (
        <div className="flex">
            <ButtonLink
                variant={returnsAutomatically || status === "inReview" ? "default" : "outline"}
                size="lg"
                className="font-semibold"
                href={target}
            >
                {returnsAutomatically ? t`Return now` : t`Return to ${returnUrlHost(returnUrl)}`}
                {returnsAutomatically ? <ArrowRight /> : <ExternalLink />}
            </ButtonLink>
        </div>
    );
}
