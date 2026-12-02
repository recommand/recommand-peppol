import { rc } from "@recommand/lib/client";
import type { Companies } from "@peppol/api/companies";
import { useState } from "react";
import { Button } from "@core/components/ui/button";
import { StatusMessage } from "@recommand/components/status-feedback";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { AlertCircle, CheckCircle2, Clock, Loader2, RefreshCw } from "lucide-react";
import { useTranslation } from "@core/hooks/use-translation";
import { useVerificationBranding } from "@peppol/components/company-verification/layout";

const client = rc<Companies>("v1");

type PaymentSectionProps = {
    companyVerificationLogId: string;
    companyName: string;
    /** Mollie's status of the session's payment, or null before one was started. */
    paymentStatus: string | null;
    isRefreshing: boolean;
    onRefresh: () => void;
    onContinue: () => void;
};

// A Dutch company's representative pays €0.01 with iDEAL from the company's bank
// account before the identity check; the payer's name links them to the company.
// Without it, support verifies the company by hand, so the step can be skipped.
export function PaymentSection({
    companyVerificationLogId,
    companyName,
    paymentStatus,
    isRefreshing,
    onRefresh,
    onContinue,
}: PaymentSectionProps) {
    const { t } = useTranslation();
    const branding = useVerificationBranding();
    const [isStarting, setIsStarting] = useState(false);
    const [startError, setStartError] = useState<string | null>(null);

    const isPaid = paymentStatus === "paid";
    const isOpen = paymentStatus === "open";
    const isProcessing = paymentStatus === "pending" || paymentStatus === "authorized";
    const isWaiting = isOpen || isProcessing;
    const hasFailed = paymentStatus === "canceled" || paymentStatus === "expired" || paymentStatus === "failed";

    const handlePay = async () => {
        try {
            setIsStarting(true);
            setStartError(null);
            const response = await client["companies"]["verification"][":companyVerificationLogId"]["start-payment"].$post({
                param: { companyVerificationLogId },
            });
            const json = await response.json();
            if (!json.success) {
                setStartError(stringifyActionFailure(json.errors));
                return;
            }
            if ("checkoutUrl" in json) {
                window.location.href = json.checkoutUrl as string;
            }
        } catch {
            setStartError(t`An unexpected error occurred. Please try again.`);
        } finally {
            setIsStarting(false);
        }
    };

    return (
        <>
            <div className="flex flex-col gap-3 rounded-lg border p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <p className="text-base font-semibold text-foreground">{t`Pay €0.01 from the company's bank account`}</p>
                    <span className="shrink-0 font-mono text-xs text-foreground">€0.01 · iDEAL</span>
                </div>
                <p className="text-sm text-pretty text-foreground/80">
                    {t`To confirm that you act for ${companyName}, pay €0.01 with iDEAL from the company's own business bank account. We compare the name of the account holder with the company's name.`}
                </p>
                <p className="border-t pt-3 text-[13px] leading-[18px] text-pretty text-muted-foreground">
                    {branding
                        // The payment goes to Recommand, so the bank statement names Recommand
                        // rather than the partner whose page this looks like.
                        ? t`This payment goes to Recommand, which runs this verification, and only serves to verify the company. It is not a subscription or a charge for any services.`
                        : t`This payment only serves to verify the company. It is not a subscription or a charge for our services.`}
                </p>
            </div>

            {isPaid && <StatusMessage tone="success" icon={CheckCircle2} description={t`We received your payment.`} />}
            {isOpen && (
                <StatusMessage
                    tone="info"
                    icon={Clock}
                    description={t`The payment has not been completed yet. You can continue paying, or continue without paying.`}
                />
            )}
            {isProcessing && (
                <StatusMessage
                    tone="info"
                    icon={Clock}
                    description={t`We are waiting for your bank to confirm the payment. This usually takes a few seconds.`}
                />
            )}
            {hasFailed && (
                <StatusMessage
                    tone="warning"
                    icon={AlertCircle}
                    description={t`The payment was not completed. You can try again, or continue without paying.`}
                />
            )}
            {startError && <StatusMessage tone="error" icon={AlertCircle} description={startError} />}

            <div className="flex flex-wrap gap-2">
                {isPaid ? (
                    <Button onClick={onContinue} size="lg" className="font-semibold">
                        {t`Continue`}
                    </Button>
                ) : (
                    <>
                        {/* While a payment is open or processed, it is checked or resumed, never replaced. */}
                        {isWaiting && (
                            <Button onClick={onRefresh} disabled={isRefreshing} size="lg" className="font-semibold">
                                {isRefreshing ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                                {t`Check the payment again`}
                            </Button>
                        )}
                        <Button
                            variant={isWaiting ? "outline" : "default"}
                            onClick={() => void handlePay()}
                            disabled={isStarting}
                            size="lg"
                            className={isWaiting ? undefined : "font-semibold"}
                        >
                            {isStarting && <Loader2 className="animate-spin" />}
                            {hasFailed ? t`Pay again with iDEAL` : t`Pay €0.01 with iDEAL`}
                        </Button>
                        <Button variant="outline" size="lg" onClick={onContinue} disabled={isStarting}>
                            {t`Continue without paying`}
                        </Button>
                    </>
                )}
            </div>
        </>
    );
}
