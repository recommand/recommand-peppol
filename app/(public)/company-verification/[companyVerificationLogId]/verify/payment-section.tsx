import { rc } from "@recommand/lib/client";
import type { Companies } from "@peppol/api/companies";
import { useState } from "react";
import { Button } from "@core/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@core/components/ui/card";
import { StatusMessage } from "@recommand/components/status-feedback";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { AlertCircle, ArrowRight, CheckCircle2, Clock, Landmark, Loader2, RefreshCw } from "lucide-react";
import { useTranslation } from "@core/hooks/use-translation";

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
            <Card>
                <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2">
                        <Landmark className="h-4 w-4 text-primary" />
                        {t`Pay €0.01 from the company's bank account`}
                    </CardTitle>
                    <CardDescription>
                        {t`To confirm that you act for ${companyName}, pay €0.01 with iDEAL from the company's own business bank account. We compare the name of the account holder with the company's name.`}
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-sm text-muted-foreground">
                    <p>{t`This payment only serves to verify the company. It is not a subscription or a charge for our services.`}</p>
                    <p>{t`Can you not pay from a business account in the company's name, for example because you are a sole proprietor with a personal account? Then continue without paying. Our team will verify the company manually, which can take a little longer.`}</p>
                </CardContent>
            </Card>

            {isPaid && (
                <StatusMessage tone="success" icon={CheckCircle2} description={t`We received your payment.`} />
            )}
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

            <div className="space-y-3">
                {isPaid ? (
                    <Button onClick={onContinue} className="w-full" size="lg">
                        <ArrowRight className="h-4 w-4" />
                        {t`Continue`}
                    </Button>
                ) : (
                    <>
                        {/* While a payment is open or processed, it is checked or resumed, never replaced. */}
                        {isWaiting && (
                            <Button onClick={onRefresh} disabled={isRefreshing} className="w-full" size="lg">
                                {isRefreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                                {t`Check the payment again`}
                            </Button>
                        )}
                        <Button
                            variant={isWaiting ? "outline" : "default"}
                            onClick={() => void handlePay()}
                            disabled={isStarting}
                            className="w-full"
                            size={isWaiting ? "default" : "lg"}
                        >
                            {isStarting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Landmark className="h-4 w-4" />}
                            {hasFailed ? t`Pay again with iDEAL` : t`Pay €0.01 with iDEAL`}
                        </Button>
                        <Button variant="ghost" onClick={onContinue} disabled={isStarting} className="w-full">
                            {t`Continue without paying`}
                        </Button>
                    </>
                )}
            </div>
        </>
    );
}
