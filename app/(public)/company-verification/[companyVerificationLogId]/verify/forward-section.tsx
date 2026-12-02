import { rc } from "@recommand/lib/client";
import type { Companies } from "@peppol/api/companies";
import { useState } from "react";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { Button } from "@core/components/ui/button";
import { FormField } from "@core/components/form-section";
import { Input } from "@core/components/ui/input";
import { StatusMessage } from "@recommand/components/status-feedback";
import { Loader2, AlertCircle, Mail, CheckCircle2, ChevronDown, Copy, Check } from "lucide-react";
import { useTranslation } from "@core/hooks/use-translation";

const client = rc<Companies>("v1");
const peppolClient = rc<Companies>("peppol");

type ForwardSectionProps = (
    | { companyVerificationLogId: string; teamId?: never; companyId?: never; onAction?: () => void }
    | { companyVerificationLogId: null; teamId: string; companyId: string; onAction?: () => void }
) & {
    /**
     * `aside` for the narrow summary beside the verification form; `inline` for a line of links inside a
     * wider step, whose form opens below it at full width.
     */
    layout?: "default" | "aside" | "inline";
};

export function ForwardSection({ companyVerificationLogId, teamId, companyId, onAction, layout = "default" }: ForwardSectionProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [email, setEmail] = useState("");
    const [requesterName, setRequesterName] = useState("");
    const [requesterEmail, setRequesterEmail] = useState("");
    const [isForwarding, setIsForwarding] = useState(false);
    const [isCopying, setIsCopying] = useState(false);
    const [copied, setCopied] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState(false);

    const handleForward = async () => {
        if (!email || !requesterName || !requesterEmail) return;

        try {
            setIsForwarding(true);
            setError(null);

            let logId = companyVerificationLogId;

            if (logId === null) {
                const res = await peppolClient[":teamId"]["companies"][":companyId"]["verify"].$post({
                    param: { teamId: teamId!, companyId: companyId! },
                    json: {},
                });
                const json = await res.json();
                if (!json.success) {
                    setError(stringifyActionFailure(json.errors));
                    return;
                }
                logId = json.verificationLogId;
            }

            const response = await client["companies"]["verification"][":companyVerificationLogId"]["forward"].$post({
                param: { companyVerificationLogId: logId },
                json: { email, requesterName, requesterEmail },
            });
            const json = await response.json();
            if (!json.success) {
                setError(stringifyActionFailure(json.errors));
                return;
            }
            setSuccess(true);
            setEmail("");
            onAction?.();
        } catch {
            setError(t`An unexpected error occurred. Please try again.`);
        } finally {
            setIsForwarding(false);
        }
    };

    const handleCopyUrl = async () => {
        try {
            setIsCopying(true);

            let logId = companyVerificationLogId;

            if (logId === null) {
                const res = await peppolClient[":teamId"]["companies"][":companyId"]["verify"].$post({
                    param: { teamId: teamId!, companyId: companyId! },
                    json: {},
                });
                const json = await res.json();
                if (!json.success) {
                    setError(stringifyActionFailure(json.errors));
                    return;
                }
                logId = json.verificationLogId;
            }

            const url = `${window.location.origin}/company-verification/${logId}/verify`;
            await navigator.clipboard.writeText(url);
            setCopied(true);
            onAction?.();
            setTimeout(() => setCopied(false), 2000);
        } catch {
            setError(t`Failed to copy URL. Please try again.`);
        } finally {
            setIsCopying(false);
        }
    };

    const isAside = layout === "aside";
    const form = success ? (
        <StatusMessage
            tone="success"
            icon={CheckCircle2}
            title={t`Verification link sent`}
            description={t`The request was forwarded successfully. You can close this page.`}
        />
    ) : (
        <div className="space-y-3">
            <div className={isAside ? "grid gap-3" : "grid gap-3 sm:grid-cols-2"}>
                <FormField label={t`Your name`} htmlFor="requesterName">
                    <Input
                        id="requesterName"
                        autoComplete="name"
                        placeholder="Jane Smith"
                        value={requesterName}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRequesterName(e.target.value)}
                    />
                </FormField>
                <FormField label={t`Your email`} htmlFor="requesterEmail">
                    <Input
                        id="requesterEmail"
                        type="email"
                        autoComplete="email"
                        placeholder="you@company.com"
                        value={requesterEmail}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setRequesterEmail(e.target.value)}
                    />
                </FormField>
            </div>
            <div className={isAside ? "flex flex-col items-start gap-3" : "flex items-end gap-2"}>
                <FormField label={t`Forward to`} htmlFor="forwardEmail" className="w-full flex-1">
                    {/* Someone else's address: the browser must not fill in the user's own. */}
                    <Input
                        id="forwardEmail"
                        type="email"
                        autoComplete="off"
                        placeholder="colleague@company.com"
                        value={email}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEmail(e.target.value)}
                    />
                </FormField>
                <Button
                    variant={isAside ? "default" : "outline"}
                    size={isAside ? "sm" : "default"}
                    className={isAside ? "font-semibold" : undefined}
                    onClick={handleForward}
                    disabled={isForwarding || !email || !requesterName || !requesterEmail}
                >
                    {isForwarding ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                        <>
                            <Mail className="h-4 w-4" />
                            {t`Forward`}
                        </>
                    )}
                </Button>
            </div>
            {error && (
                <StatusMessage tone="error" icon={AlertCircle} description={error} />
            )}
        </div>
    );

    if (isAside || layout === "inline") {
        // Both are ways to hand the verification to someone else, so they read alike.
        const linkClassName =
            "font-semibold text-primary underline decoration-1 [text-underline-position:from-font] hover:text-primary/80 disabled:opacity-50";
        return (
            <div className="flex flex-col gap-3">
                <div
                    className={
                        isAside
                            ? "flex flex-col gap-1 text-[13px] leading-[18px]"
                            : "flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm"
                    }
                >
                    <p className={isAside ? "text-foreground/80" : "text-muted-foreground"}>{t`Not the right person to complete this?`}</p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                        <button
                            type="button"
                            onClick={() => setOpen((v) => !v)}
                            aria-expanded={open}
                            className={linkClassName}
                        >
                            {t`Forward to someone else`}
                        </button>
                        <button
                            type="button"
                            onClick={handleCopyUrl}
                            disabled={isCopying}
                            className={linkClassName}
                        >
                            {copied ? t`Copied!` : t`Copy verification URL`}
                        </button>
                    </div>
                </div>
                {open && <div className={isAside ? "[&_input]:bg-background" : undefined}>{form}</div>}
            </div>
        );
    }

    return (
        <div className="border-t pt-6 space-y-4">
            <div className="flex flex-col items-center gap-2">
                <p className="text-sm text-muted-foreground">{t`Not the right person to complete this?`}</p>
                <div className="flex gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setOpen((v) => !v)}
                    >
                        <Mail className="h-4 w-4" />
                        {t`Forward to someone else`}
                        <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleCopyUrl}
                        disabled={isCopying}
                    >
                        {isCopying ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                        ) : copied ? (
                            <Check className="h-4 w-4" />
                        ) : (
                            <Copy className="h-4 w-4" />
                        )}
                        {copied ? t`Copied!` : t`Copy verification URL`}
                    </Button>
                </div>
            </div>
            {open && form}
        </div>
    );
}
