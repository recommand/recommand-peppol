import type { SmpProviderId } from "@peppol/data/peppol-providers";

/**
 * Whether a company in this team ever reaches a Peppol network. A playground team
 * simulates the network unless it was put on the test network; every other team is
 * on the production network.
 */
export function shouldInteractWithPeppolNetwork({
    isPlayground,
    useTestNetwork,
}: {
    isPlayground?: boolean | null;
    useTestNetwork?: boolean | null;
}): boolean {
    isPlayground = isPlayground ?? false;
    useTestNetwork = useTestNetwork ?? false;
    if(isPlayground){
        if(useTestNetwork){
            return true;
        }else{
            return false;
        }
    }else{
        return true;
    }
}

/** What a verified company can do on Peppol. */
export type PeppolUse = "playground" | "sendAndReceive" | "sendOnly";

/**
 * What being verified lets a company do: a playground team's documents never
 * reach the network, and only a company that is set to receive is registered
 * there as a recipient.
 */
export function getPeppolUse({
    isSmpRecipient,
    isPlayground,
    useTestNetwork,
}: {
    isSmpRecipient: boolean;
    isPlayground?: boolean | null;
    useTestNetwork?: boolean | null;
}): PeppolUse {
    if (!shouldInteractWithPeppolNetwork({ isPlayground, useTestNetwork })) {
        return "playground";
    }
    return isSmpRecipient ? "sendAndReceive" : "sendOnly";
}

/**
 * Whether a company has to be verified before it is published on its SMP or sends.
 * A playground company never has to be: a playground simulates the network or uses
 * the Peppol test network, never the production network, and its verification is
 * simulated as well, so waiting for one would only stand in the way of testing.
 * Otherwise the team's verification level decides, except on the French production
 * network: the French platform takes a participant only once its KYC is done, and
 * that KYC is collected by our company verification. A company there needs
 * verification whatever its team's level allows; lax and trusted teams included.
 *
 * Leaving `isPlayground` out treats the team as a production team, the stricter answer.
 */
export function requiresCompanyVerification({
    isPlayground,
    verificationRequirements,
    smpProvider,
    useTestNetwork,
}: {
    isPlayground?: boolean | null;
    verificationRequirements?: string | null;
    smpProvider: SmpProviderId;
    useTestNetwork?: boolean | null;
}): boolean {
    if (isPlayground) {
        return false;
    }
    if (verificationRequirements === "strict") {
        return true;
    }
    return smpProvider === "at-shared-smp-fr" && !useTestNetwork;
}

export function shouldRegisterWithSmp({
    isPlayground,
    useTestNetwork,
    isSmpRecipient,
    isVerified,
    verificationRequirements,
    smpProvider,
}: {
    isPlayground?: boolean;
    useTestNetwork?: boolean;
    isSmpRecipient: boolean;
    isVerified: boolean;
    verificationRequirements?: string;
    smpProvider: SmpProviderId;
}): boolean {
    // Only allow registration with the SMP if the company is an SMP recipient and is verified
    const requiresVerification = requiresCompanyVerification({ isPlayground, verificationRequirements, smpProvider, useTestNetwork });
    return shouldInteractWithPeppolNetwork({ isPlayground, useTestNetwork }) && isSmpRecipient && (!requiresVerification || isVerified);
}

/**
 * The same rule for screens, which know a company's country and the team's network
 * but not the company's providers: a French company is on the French providers
 * (resolveDefaultPeppolProviders), so on the production network it has to be
 * verified whatever its team's level. On the test network the French platform skips
 * KYC and the team's level decides, as it does on the server.
 */
export function isVerificationEnforced({
    isPlayground,
    verificationRequirements,
    country,
    useTestNetwork,
}: {
    isPlayground?: boolean | null;
    verificationRequirements?: string | null;
    country?: string | null;
    useTestNetwork: boolean | null | undefined;
}): boolean {
    return requiresCompanyVerification({
        isPlayground,
        verificationRequirements,
        smpProvider: country?.toUpperCase() === "FR" ? "at-shared-smp-fr" : "recommand-smp1",
        useTestNetwork,
    });
}
