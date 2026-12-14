import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { AppLogo } from "@core/components/app-logo";
import { StatusPixel } from "@core/components/ui/status-pixel";
import { setPreferredLanguage, useTranslation } from "@core/hooks/use-translation";
import { useUser } from "@core/hooks/user";
import { cn } from "@core/lib/utils";
import type { Languages } from "@core/api/languages";
import { rc } from "@recommand/lib/client";
import { BrandingScope } from "@peppol/components/branding-scope";
import type { PublicBranding } from "@peppol/lib/branding";

const languagesClient = rc<Languages>("core");

export const SUPPORT_EMAIL = "support@recommand.eu";

/** The branding of the team the verification is for, or null for Recommand's own look. */
const BrandingContext = createContext<PublicBranding | null>(null);

/** The branding the surrounding verification page shows, or null without one. */
export function useVerificationBranding() {
    return useContext(BrandingContext);
}

// On wide screens the header, page and footer share one centred column, so the
// page does not stick to the left edge with an empty band on the right.
const FRAME_WIDTH = "mx-auto w-full max-w-[1440px]";

/**
 * The frame of the public verification pages: a top bar with the logo and a
 * language switch, the page on the `ground`, and a footer with support and the
 * legal links.
 *
 * With a team's branding, the top bar shows the team's logo or name instead of
 * ours, the team's colours, corners and font apply throughout, and the footer
 * names Recommand, since the flow and the terms accepted in it remain Recommand's.
 */
export function VerificationLayout({
    children,
    ground = "background",
    branding = null,
}: {
    children: ReactNode;
    /** `muted` for pages that show their content on cards. */
    ground?: "background" | "muted";
    branding?: PublicBranding | null;
}) {
    const { t } = useTranslation();
    const supportEmail = branding?.supportEmail ?? SUPPORT_EMAIL;
    // The frame is exactly the viewport: the header and footer stay put and only
    // the page between them scrolls, and only when it does not fit.
    const frameClassName = cn("flex h-svh flex-col overflow-hidden", ground === "muted" ? "bg-muted" : "bg-background");
    const frame = (
        <>
            <header className="shrink-0 border-b bg-background px-4 md:px-16">
                <div className={cn(FRAME_WIDTH, "flex h-16 items-center justify-between gap-4 [@media(max-height:720px)]:h-14")}>
                <div className="flex min-w-0 items-center gap-4">
                    <HeaderLogo branding={branding} />
                    <span className="hidden h-5 w-px shrink-0 bg-border sm:block" aria-hidden />
                    <span className="hidden truncate text-sm text-foreground/80 sm:block">{t`Company verification`}</span>
                </div>
                <LanguageSwitch />
                </div>
            </header>
            <main className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
                <div className="px-4 py-8 md:px-16 md:pt-12 md:pb-12 [@media(max-height:820px)]:md:py-8 [@media(max-height:720px)]:py-6 [@media(max-height:720px)]:md:py-6">
                    <div className={FRAME_WIDTH}>{children}</div>
                </div>
            </main>
            <footer className="shrink-0 border-t bg-background px-4 py-4 md:px-16 md:pt-5 md:pb-6 [@media(max-height:720px)]:md:py-3">
                <div className={cn(FRAME_WIDTH, "flex flex-wrap items-center justify-between gap-x-4 gap-y-2")}>
                <div className="flex items-baseline gap-1 text-table-head uppercase">
                    <span className="hidden text-muted-foreground sm:inline">{t`Questions?`}</span>
                    <a href={`mailto:${supportEmail}`} className="text-primary underline decoration-1 [text-underline-position:from-font]">
                        {supportEmail}
                    </a>
                </div>
                <nav className="flex items-baseline gap-5 text-table-head uppercase">
                    {branding && <span className="text-muted-foreground">{t`Powered by Recommand`}</span>}
                    <a href="https://recommand.eu/en/legal/privacy" target="_blank" rel="noopener noreferrer" className="text-muted-foreground hover:text-foreground">
                        {t`Privacy`}
                    </a>
                    <a href="https://recommand.eu/en/legal/terms" target="_blank" rel="noopener noreferrer" className="text-muted-foreground hover:text-foreground">
                        {t`Terms`}
                    </a>
                </nav>
                </div>
            </footer>
        </>
    );
    return (
        <BrandingContext.Provider value={branding}>
            {branding ? (
                <BrandingScope
                    primaryColor={branding.primaryColor}
                    primaryTextColor={branding.primaryTextColor}
                    secondaryColor={branding.secondaryColor}
                    secondaryTextColor={branding.secondaryTextColor}
                    backgroundColor={branding.backgroundColor}
                    backgroundTextColor={branding.backgroundTextColor}
                    cornerRadius={branding.cornerRadius}
                    fontFamily={branding.fontFamily}
                    className={frameClassName}
                >
                    {frame}
                </BrandingScope>
            ) : (
                <div className={frameClassName}>{frame}</div>
            )}
        </BrandingContext.Provider>
    );
}

/** The team's logo, else its name, else ours. */
function HeaderLogo({ branding }: { branding: PublicBranding | null }) {
    if (branding?.logoUrl) {
        return <img src={branding.logoUrl} alt={branding.displayName ?? ""} className="h-7 w-auto max-w-40 shrink-0 object-contain object-left" />;
    }
    if (branding?.displayName) {
        return <span className="max-w-60 shrink-0 truncate text-base font-semibold tracking-tight text-foreground">{branding.displayName}</span>;
    }
    return <AppLogo className="h-[22px] w-auto shrink-0" />;
}

/** The eyebrow, title and introduction of a verification page. */
export function VerificationHeading({
    eyebrow,
    title,
    description,
}: {
    eyebrow?: ReactNode;
    title: ReactNode;
    description?: ReactNode;
}) {
    return (
        <div className="flex flex-col gap-2">
            {eyebrow && <SectionLabel>{eyebrow}</SectionLabel>}
            <h1 className="text-page-title text-foreground">{title}</h1>
            {description && <p className="text-sm text-pretty text-foreground/80">{description}</p>}
        </div>
    );
}

/** A small capitalised label above a group of facts. */
export function SectionLabel({ children }: { children: ReactNode }) {
    return <p className="text-table-head text-muted-foreground uppercase">{children}</p>;
}

/** The steps of the flow, with the current one half filled. */
export function VerificationSteps({ steps, current }: { steps: string[]; current: number }) {
    return (
        <ol className="flex items-center gap-3">
            {steps.map((label, index) => {
                const state = index < current ? "done" : index === current ? "current" : "upcoming";
                return (
                    <li key={label} className={cn("flex min-w-0 items-center gap-3", index > 0 && "flex-1")}>
                        {index > 0 && (
                            <span
                                aria-hidden
                                className={cn("h-px min-w-3 flex-1", index <= current ? "bg-status-normal" : "bg-border")}
                            />
                        )}
                        <span className="flex shrink-0 items-center gap-2" aria-current={state === "current" ? "step" : undefined}>
                            <StatusPixel size="lg" shape={state === "done" ? "filled" : state === "current" ? "half" : "outline"} />
                            <span className="text-micro text-muted-foreground tabular-nums">{String(index + 1).padStart(2, "0")}</span>
                            <span
                                className={cn(
                                    "text-sm",
                                    state === "current" && "font-semibold text-foreground",
                                    state === "done" && "text-foreground",
                                    state === "upcoming" && "text-muted-foreground",
                                    // On small screens only the current step keeps its label.
                                    state !== "current" && "sr-only sm:not-sr-only",
                                )}
                            >
                                {label}
                            </span>
                        </span>
                    </li>
                );
            })}
        </ol>
    );
}

export type VerificationState = "progress" | "success" | "attention" | "info";

const STATE_PIXEL = {
    progress: { shape: "half", tone: "normal" },
    success: { shape: "filled", tone: "positive" },
    attention: { shape: "filled", tone: "attention" },
    info: { shape: "outline", tone: "normal" },
} as const;

/**
 * Where a verification stands, as a card on the muted ground: a pixel and a
 * title, what it means, and what can be done next as children.
 */
export function VerificationStatusCard({
    state,
    title,
    description,
    children,
}: {
    state: VerificationState;
    title: ReactNode;
    description?: ReactNode;
    children?: ReactNode;
}) {
    return (
        <section className="flex w-full flex-col gap-4 rounded-lg border bg-background p-5 sm:max-w-[440px]" aria-live="polite">
            <div className="flex items-center gap-3">
                <StatusPixel size="xl" {...STATE_PIXEL[state]} />
                <h2 className="text-xl font-semibold tracking-[-0.02em] text-foreground">{title}</h2>
            </div>
            {description && <div className="text-sm text-pretty text-foreground/80">{description}</div>}
            {children}
        </section>
    );
}

/** The page of a verification's state: its heading and one status card. */
export function VerificationStatusPage({
    eyebrow,
    branding = null,
    children,
}: {
    eyebrow?: ReactNode;
    branding?: PublicBranding | null;
    children: ReactNode;
}) {
    const { t } = useTranslation();
    return (
        <VerificationLayout ground="muted" branding={branding}>
            <div className="flex flex-col gap-8 [@media(max-height:820px)]:gap-6">
                <VerificationHeading eyebrow={eyebrow} title={t`Verification status`} />
                {children}
            </div>
        </VerificationLayout>
    );
}

/** A list of steps or addresses with a status on the right, as in a status card. */
export function StatusRows({ children }: { children: ReactNode }) {
    return <div className="flex flex-col [&>*:not(:last-child)]:border-b">{children}</div>;
}

export function StatusRow({ label, status, mono = false, muted = false }: { label: ReactNode; status: ReactNode; mono?: boolean; muted?: boolean }) {
    return (
        <div className="flex items-center justify-between gap-3 py-2">
            <span className={cn("min-w-0 text-[13px] leading-[18px]", muted ? "text-muted-foreground" : "text-foreground", mono && "font-mono text-xs")}>
                {label}
            </span>
            {status}
        </div>
    );
}

/** A note on the muted ground inside a status card. */
export function StatusNote({ children }: { children: ReactNode }) {
    return <div className="rounded-md bg-muted px-4 py-3 text-[13px] leading-[18px] text-pretty text-foreground/80">{children}</div>;
}

/**
 * A mail link to support that names the company in the subject: the team's own
 * support address on a branded page that has one, otherwise ours.
 */
export function SupportLink({ companyId }: { companyId: string }) {
    const supportEmail = useVerificationBranding()?.supportEmail ?? SUPPORT_EMAIL;
    return (
        <a
            href={`mailto:${supportEmail}?subject=${encodeURIComponent(`Company Verification Assistance for ${companyId}`)}`}
            className="text-primary underline decoration-1 [text-underline-position:from-font] hover:text-primary/80"
        >
            {supportEmail}
        </a>
    );
}

/** A label and its value on one line, as in the summary beside the form. */
export function FactRow({ label, value, mono = false }: { label: ReactNode; value: ReactNode; mono?: boolean }) {
    return (
        <div className="flex justify-between gap-3 text-[13px] leading-[18px]">
            <span className="shrink-0 text-muted-foreground">{label}</span>
            <span className={cn("min-w-0 text-right text-foreground", mono && "font-mono text-xs leading-[18px]")}>{value}</span>
        </div>
    );
}

/** A Peppol address in the scheme:identifier notation. */
export function formatPeppolIdentifier({ scheme, identifier }: { scheme: string; identifier: string }) {
    return `${scheme}:${identifier}`;
}

/**
 * Switches the language for someone who is not signed in, like on the sign-in
 * pages. A signed-in user's own language wins, so it is hidden for them.
 */
function LanguageSwitch() {
    const { language } = useTranslation();
    const user = useUser();
    const [codes, setCodes] = useState<string[]>([]);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const res = await languagesClient.languages.$get();
                const data = await res.json();
                if (!cancelled && data.success) setCodes(orderLanguages(data.languages.map((lang) => lang.code)));
            } catch {
                // Without the list there is nothing to switch to.
            }
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    if (user || codes.length < 2) return null;

    return (
        <div className="flex items-center gap-1.5 text-micro">
            {codes.map((code, index) => (
                <span key={code} className="flex items-center gap-1.5">
                    {index > 0 && <span className="text-muted-foreground" aria-hidden>·</span>}
                    <button
                        type="button"
                        onClick={() => void setPreferredLanguage(code)}
                        aria-pressed={code === language}
                        className={cn(
                            "rounded-sm uppercase focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                            code === language ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                        )}
                    >
                        {code}
                    </button>
                </span>
            ))}
        </div>
    );
}

const LANGUAGE_ORDER = ["en", "nl", "fr", "de"];

function orderLanguages(codes: string[]) {
    const rank = (code: string) => {
        const index = LANGUAGE_ORDER.indexOf(code);
        return index === -1 ? LANGUAGE_ORDER.length : index;
    };
    return [...codes].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}
