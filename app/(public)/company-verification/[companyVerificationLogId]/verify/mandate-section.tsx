import { rc } from "@recommand/lib/client";
import type { Companies } from "@peppol/api/companies";
import { useState } from "react";
import { Button } from "@core/components/ui/button";
import { Checkbox } from "@core/components/ui/checkbox";
import { StatusMessage } from "@recommand/components/status-feedback";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { AlertCircle, Loader2 } from "lucide-react";
import { FactRow } from "@peppol/components/company-verification/layout";
import { useTranslation } from "@core/hooks/use-translation";
import type { VerificationCountrySpecific } from '@peppol/types/verification-country-specific';

const client = rc<Companies>("v1");

type MandateSectionProps = {
    companyVerificationLogId: string;
    companyName: string;
    /** The document's own name, as it appears on the PDF. */
    mandateTitle: string | null;
    firstName: string;
    lastName: string;
    countrySpecific?: VerificationCountrySpecific | null;
    isSigning: boolean;
    signError: string | null;
    onBack: () => void;
    onSign: () => void;
};

export function MandateSection({
    companyVerificationLogId,
    companyName,
    mandateTitle,
    firstName,
    lastName,
    countrySpecific,
    isSigning,
    signError,
    onBack,
    onSign,
}: MandateSectionProps) {
    const { t } = useTranslation();
    const [downloadError, setDownloadError] = useState<string | null>(null);
    const [hasAgreed, setHasAgreed] = useState(false);
    const [isDownloading, setIsDownloading] = useState(false);

    const fullName = `${firstName} ${lastName}`.trim();
    // Older contexts predate the per-jurisdiction title, so fall back to ours.
    const documentTitle = mandateTitle ?? t`Mandate for electronic invoicing`;

    const handleDownload = async () => {
        try {
            setIsDownloading(true);
            setDownloadError(null);
            const response = await client["companies"]["verification"][":companyVerificationLogId"]["mandate-draft"].$post({
                param: { companyVerificationLogId },
                json: { firstName, lastName, countrySpecific },
            });
            if (!response.ok) {
                const json = (await response.json().catch(() => null)) as { errors?: unknown } | null;
                setDownloadError(
                    json?.errors
                        ? stringifyActionFailure(json.errors as Parameters<typeof stringifyActionFailure>[0])
                        : t`We could not prepare your mandate. Please try again.`,
                );
                return;
            }
            const blob = await response.blob();
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `mandate-${companyVerificationLogId}.pdf`;
            link.click();
            URL.revokeObjectURL(url);
        } catch {
            setDownloadError(t`We could not prepare your mandate. Please try again.`);
        } finally {
            setIsDownloading(false);
        }
    };

    return (
        <>
            {countrySpecific?.country === 'FR' && (
                <FactRow label={t`Establishment SIRET`} value={countrySpecific.siret} mono />
            )}

            <div className="flex items-center gap-4 rounded-lg border p-4">
                <MandateDocumentIcon />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <p className="text-sm font-semibold text-foreground">{documentTitle}</p>
                    <p className="text-[13px] leading-[18px] text-muted-foreground">{t`PDF, drawn up for ${fullName}`}</p>
                </div>
                <Button variant="outline" size="sm" onClick={() => void handleDownload()} disabled={isDownloading}>
                    {isDownloading && <Loader2 className="animate-spin" />}
                    {t`Download`}
                </Button>
            </div>

            {downloadError && <StatusMessage tone="error" icon={AlertCircle} description={downloadError} />}

            <label className="flex cursor-pointer items-start gap-2">
                <Checkbox
                    checked={hasAgreed}
                    onCheckedChange={(checked) => setHasAgreed(checked === true)}
                    className="mt-0.5"
                />
                <span className="text-[13px] leading-[18px] text-foreground/80">
                    {t`I, ${fullName}, have read the mandate and sign it electronically on behalf of ${companyName}.`}
                </span>
            </label>

            {signError && <StatusMessage tone="error" icon={AlertCircle} description={signError} />}

            <div className="flex flex-col gap-2">
                <div className="flex flex-wrap gap-2">
                    <Button onClick={onSign} disabled={!hasAgreed || isSigning} size="lg" className="font-semibold">
                        {isSigning && <Loader2 className="animate-spin" />}
                        {isSigning ? t`Preparing signature...` : t`Sign with identity verification`}
                    </Button>
                    <Button variant="outline" size="lg" onClick={onBack} disabled={isSigning}>
                        {t`Back to your details`}
                    </Button>
                </div>
                <p className="text-[13px] leading-[18px] text-muted-foreground">
                    {t`You will be redirected to our verification partner. Your verified identity is the proof of signature that is recorded on the mandate.`}
                </p>
            </div>
        </>
    );
}

/** A small drawing of a document, for the mandate's row. */
function MandateDocumentIcon() {
    return (
        <div aria-hidden className="flex h-14 w-11 shrink-0 flex-col gap-1 border-[1.5px] border-status-normal bg-background px-1.5 py-2">
            {["w-[22px]", "w-[28px]", "w-[18px]", "w-[26px]", "w-5"].map((width) => (
                <span key={width} className={`h-0.5 shrink-0 bg-input ${width}`} />
            ))}
        </div>
    );
}
