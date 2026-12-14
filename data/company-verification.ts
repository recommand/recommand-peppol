import { companyVerificationLog } from "@peppol/db/schema";
import { companies } from "@peppol/db/schema";
import { db } from "@recommand/db";
import { and, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { requiresArratechKycReview } from "./at/kyc";
import { UserFacingError } from "@peppol/utils/util";
import { verifyCompany } from "./companies";
import { getCompany, getCompanyById, type Company } from "@peppol/data/companies";
import { getTeamExtension } from "./teams";
import { shouldRegisterWithSmp } from "@peppol/utils/playground";
import { unregisterCompanyRegistrations, upsertCompanyRegistrations } from "./smp-providers";
import { publishCompanyVerificationEvent } from "./company-verification-webhooks";
import type { VerificationCountrySpecific } from '@peppol/types/verification-country-specific';
import { submitVerificationIdentity, restartVerificationIdentity } from '@peppol/data/verification-submission';
import { assertCompanyIdentifiersAllowed, assertIdentifiersFreeForRecipient } from "./company-identifiers";
import { registerReleasingDerivedIdentifiers } from "./derived-identifiers";
import { lockCompanyRow, sameCompanyIdentity } from "./company-row-lock";
import { getCurrentVerificationSession } from "./current-verification-session";
import { sessionMatchesCompany } from "./at/kyc-onboarding-state";
import { namesMatch } from "@peppol/utils/names-match";
import { checkRepresentative, findRepresentativeReview, notifySupportOfRepresentativeReview } from "./representative-checks";
import { refreshVerificationPayment } from "./verification-payment";
import { getDiditWorkflowId } from "./didit/client";

export type CompanyVerificationLog = typeof companyVerificationLog.$inferSelect;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type CompanyVerificationStatus = CompanyVerificationLog["status"];
export type CompanyVerificationFinalStatus = Extract<CompanyVerificationStatus, "verified" | "rejected" | "error">;
export type PlaygroundVerificationOutcome = Extract<CompanyVerificationFinalStatus, "verified" | "rejected">;

export type FinalizeCompanyVerificationResult = {
  status: CompanyVerificationFinalStatus;
  errorMessage: string | null;
};

const OPEN_VERIFICATION_STATUSES = ["opened", "idVerificationRequested", "inReview"] as const;
const FINAL_VERIFICATION_STATUSES = ["verified", "rejected", "error"] as const;
const VERIFICATION_REVOKED_MESSAGE =
  "Verification session revoked because the company enterprise number or VAT number changed.";

export function isFinalVerificationStatus(
  status: CompanyVerificationStatus
): status is CompanyVerificationFinalStatus {
  return (FINAL_VERIFICATION_STATUSES as readonly string[]).includes(status);
}

export { namesMatch };

export async function getCompanyVerificationLog(
  id: string
): Promise<CompanyVerificationLog | undefined> {
  return await db
    .select()
    .from(companyVerificationLog)
    .where(eq(companyVerificationLog.id, id))
    .then((rows) => rows[0]);
}

export async function revokeOpenCompanyVerificationSessions(companyId: string): Promise<void> {
  await db
    .update(companyVerificationLog)
    .set({
      status: "rejected",
      errorMessage: VERIFICATION_REVOKED_MESSAGE,
    })
    .where(
      and(
        eq(companyVerificationLog.companyId, companyId),
        inArray(companyVerificationLog.status, [...OPEN_VERIFICATION_STATUSES])
      )
    );
}

export function getBaseUrlOrThrow(): string {
  const baseUrl = process.env.BASE_URL;
  if (!baseUrl) {
    throw new Error("BASE_URL environment variable is not set");
  }

  return baseUrl;
}

function getCompanyVerificationErrorMessage({
  error,
  status,
}: {
  error: unknown;
  status: "verified" | "rejected";
}): string {
  if (error instanceof UserFacingError) {
    return error.message;
  }

  if (status === "verified") {
    return "Identity verification succeeded, but we could not activate your company on the Peppol network. Please contact support@recommand.eu for assistance.";
  }

  return "We could not complete this verification because the company could not be updated on the Peppol network. Please contact support@recommand.eu for assistance.";
}

async function setCompanyVerificationError({
  companyVerificationLogId,
  verificationProofReference,
  errorMessage,
}: {
  companyVerificationLogId: string;
  verificationProofReference: string;
  errorMessage: string;
}): Promise<void> {
  await db
    .update(companyVerificationLog)
    .set({
      status: "error",
      verificationProofReference,
      errorMessage,
    })
    .where(eq(companyVerificationLog.id, companyVerificationLogId));
}

export async function finalizeCompanyVerification({
  companyVerificationLogId,
  company,
  status,
  verificationProofReference,
  rejectionReason,
}: {
  companyVerificationLogId: string;
  company: Company;
  status: "verified" | "rejected";
  verificationProofReference: string;
  rejectionReason?: string | null;
}): Promise<FinalizeCompanyVerificationResult> {
  const existingLog = await getCompanyVerificationLog(companyVerificationLogId);
  if (!existingLog) {
    throw new UserFacingError("Company verification log not found");
  }
  if (isFinalVerificationStatus(existingLog.status)) {
    return {
      status: existingLog.status,
      errorMessage: existingLog.errorMessage,
    };
  }

  const isVerified = status === "verified";
  const errorMessage = isVerified ? null : rejectionReason || null;
  const teamExtension = await getTeamExtension(company.teamId);
  const useTestNetwork = teamExtension?.useTestNetwork ?? false;
  const verificationRequirements = teamExtension?.verificationRequirements ?? undefined;
  const smpStateBase = {
    isPlayground: teamExtension?.isPlayground,
    useTestNetwork,
    isSmpRecipient: company.isSmpRecipient,
    verificationRequirements,
    smpProvider: company.smpProvider,
  };
  const wasRegistered =
    shouldRegisterWithSmp({ ...smpStateBase, isVerified: company.isVerified }) ||
    // A session waiting on Arratech's KYC already registered the participant, so
    // a refusal has to take it back off their SMP.
    (existingLog.status === "inReview" &&
      company.smpProvider === "at-shared-smp-fr" &&
      shouldRegisterWithSmp({ ...smpStateBase, isVerified: true }));
  const shouldBeRegistered = shouldRegisterWithSmp({ ...smpStateBase, isVerified });
  const smpTransition =
    !wasRegistered && shouldBeRegistered
      ? "register"
      : wasRegistered && !shouldBeRegistered
        ? "unregister"
        : "none";

  const rollbackSmpTransition = async (): Promise<void> => {
    if (smpTransition === "register") {
      try {
        await unregisterCompanyRegistrations({ companyId: company.id, useTestNetwork });
      } catch (rollbackError) {
        console.error(`Failed to unregister company ${company.id} while rolling back verification finalization:`, rollbackError);
      }
    }

    if (smpTransition === "unregister") {
      try {
        await upsertCompanyRegistrations({ companyId: company.id, useTestNetwork });
      } catch (rollbackError) {
        console.error(`Failed to restore SMP registrations for company ${company.id} while rolling back verification finalization:`, rollbackError);
      }
    }
  };

  if (smpTransition === "register") {
    // A refusal before anything was registered must not be rolled back: the
    // rollback unregisters, which would reach the participant of the company that
    // holds the identifier.
    let registrationStarted = false;
    const register = async () => {
      await assertIdentifiersFreeForRecipient(company.id);
      registrationStarted = true;
      await upsertCompanyRegistrations({ companyId: company.id, useTestNetwork });
    };
    try {
      // An identifier the company's country derives for it, such as the Finnish OVT
      // code, never holds up the verification.
      await registerReleasingDerivedIdentifiers({
        company,
        useTestNetwork,
        register,
        undoRegistration: async () => {
          if (registrationStarted) {
            await rollbackSmpTransition();
            registrationStarted = false;
          }
        },
      });
    } catch (error) {
      if (registrationStarted) {
        await rollbackSmpTransition();
      }
      console.error(`Failed to register company ${company.id} with SMP while finalizing verification:`, error);
      const errorMessage = getCompanyVerificationErrorMessage({ error, status });
      await setCompanyVerificationError({
        companyVerificationLogId,
        verificationProofReference,
        errorMessage,
      });
      await publishCompanyVerificationEvent({
        verificationEventId: companyVerificationLogId,
        teamId: company.teamId,
        companyId: company.id,
        status: "error",
        errorMessage,
      });
      return { status: "error", errorMessage };
    }
  }

  if (smpTransition === "unregister") {
    try {
      await unregisterCompanyRegistrations({ companyId: company.id, useTestNetwork });
    } catch (error) {
      await rollbackSmpTransition();
      console.error(`Failed to unregister company ${company.id} from SMP while finalizing verification:`, error);
      const errorMessage = getCompanyVerificationErrorMessage({ error, status });
      await setCompanyVerificationError({
        companyVerificationLogId,
        verificationProofReference,
        errorMessage,
      });
      await publishCompanyVerificationEvent({
        verificationEventId: companyVerificationLogId,
        teamId: company.teamId,
        companyId: company.id,
        status: "error",
        errorMessage,
      });
      return { status: "error", errorMessage };
    }
  }

  try {
    await db.transaction(async (tx) => {
      await tx
        .update(companyVerificationLog)
        .set({ status, verificationProofReference, errorMessage })
        .where(eq(companyVerificationLog.id, companyVerificationLogId));
      await tx
        .update(companies)
        .set({
          isVerified,
          verificationProofReference,
        })
        .where(eq(companies.id, company.id));
    });
  } catch (error) {
    await rollbackSmpTransition();
    throw error;
  }

  await publishCompanyVerificationEvent({
    verificationEventId: companyVerificationLogId,
    teamId: company.teamId,
    companyId: company.id,
    status,
    errorMessage,
  });

  return { status, errorMessage };
}

/**
 * Whether asking to verify the company again can continue its current session
 * instead of starting a new one. A session still open for the company as it reads
 * now is continued: a new one would hide it, and with it an identity check that
 * may already be under review. A final session, or one taken for company details
 * that have since changed, is replaced.
 */
export function canContinueVerificationSession(
  session: CompanyVerificationLog | undefined,
  company: Pick<Company, "enterpriseNumber" | "name" | "country" | "address" | "postalCode" | "city">
): session is CompanyVerificationLog {
  return (
    !!session &&
    (OPEN_VERIFICATION_STATUSES as readonly string[]).includes(session.status) &&
    sessionMatchesCompany(session, company, session.arratechOnboarding)
  );
}

/**
 * Where a session sends the representative once it is done. `returnUrl` is one the
 * caller passes, already checked (lib/return-url.ts): it is stored on the session it
 * starts or continues, replacing an earlier one, since the caller knows where its
 * user is now. Without one, a continued session keeps its own, and a new session
 * takes `inheritedReturnUrl`: the one of the session it follows on from, so a
 * representative who starts again from an old link still returns to the partner.
 */
export type SessionReturnUrl = { returnUrl?: string; inheritedReturnUrl?: string | null };

/**
 * Continues the company's current session when it can be continued, or starts a new
 * one recording the company as it reads now. Customer and support requests share it,
 * so both treat changed company details the same way. Runs in the caller's
 * transaction, which holds the company row for update and read `session` under it.
 */
export async function continueOrStartVerificationSession(
  tx: Transaction,
  company: Company,
  session: CompanyVerificationLog | undefined,
  { returnUrl, inheritedReturnUrl }: SessionReturnUrl = {}
): Promise<{ log: CompanyVerificationLog; created: boolean }> {
  if (canContinueVerificationSession(session, company)) {
    if (returnUrl === undefined || returnUrl === session.returnUrl) {
      return { log: session, created: false };
    }
    const [updated] = await tx
      .update(companyVerificationLog)
      .set({ returnUrl })
      .where(eq(companyVerificationLog.id, session.id))
      .returning();
    return { log: updated, created: false };
  }
  const log = await tx
    .insert(companyVerificationLog)
    .values({
      companyId: company.id,
      companyName: company.name,
      enterpriseNumber: company.enterpriseNumber,
      address: company.address,
      postalCode: company.postalCode,
      city: company.city,
      country: company.country,
      returnUrl: returnUrl ?? inheritedReturnUrl ?? null,
    })
    .returning()
    .then((rows) => rows[0]);
  return { log, created: true };
}

export async function createCompanyVerificationLog({
  teamId,
  companyId,
  returnUrl,
  inheritedReturnUrl,
}: {
  teamId: string;
  companyId: string;
} & SessionReturnUrl): Promise<{ log: CompanyVerificationLog; verificationUrl: string; created: boolean }> {
  const baseUrl = getBaseUrlOrThrow();

  const company = await getCompany(teamId, companyId);
  if (!company) {
    throw new UserFacingError("Company not found");
  }

  // An identifier the company's SMP refuses would block the onboarding after the
  // representative has been through the identity check; it is refused here instead.
  await assertCompanyIdentifiersAllowed(company, await getTeamExtension(teamId));

  const { log, created } = await db.transaction(async (tx) => {
    // Held for update so that two requests for the same company, such as a double
    // click, take turns: the second continues the session the first created.
    const current = await lockCompanyRow(tx, companyId, "update");
    if (!current || current.teamId !== teamId) {
      throw new UserFacingError("Company not found");
    }
    return continueOrStartVerificationSession(tx, current, await getCurrentVerificationSession(companyId, tx), {
      returnUrl,
      inheritedReturnUrl,
    });
  });

  const verificationUrl = `${baseUrl}/company-verification/${log.id}/verify`;
  return { log, verificationUrl, created };
}

export type VerificationFollowUp = "companyVerified" | "continue" | "startNew" | "retry";

/**
 * What the link of a finished session leads on to. Links stay in inboxes long after
 * their session ended, rejected or replaced by a newer link, so whoever opens one is
 * shown where the company's verification stands now rather than only the old
 * outcome: `companyVerified` when nothing is left to do, `continue` when the company
 * has an open session to continue, and `startNew` when a new one has to be started.
 * `retry` is `startNew` for the company's current session itself, whose link is not
 * old but whose attempt failed. Null when the session is not finished, was withdrawn
 * by support, or is the company's current session and ended in an activation error,
 * which a new identity check would not resolve.
 */
export async function getVerificationFollowUp(
  log: CompanyVerificationLog,
  company: Company
): Promise<VerificationFollowUp | null> {
  if (log.withdrawal !== null || !isFinalVerificationStatus(log.status)) {
    return null;
  }
  if (company.isVerified) {
    return log.status === "verified" ? null : "companyVerified";
  }
  const current = await getCurrentVerificationSession(company.id);
  if (current?.id === log.id) {
    return log.status === "error" ? null : "retry";
  }
  return canContinueVerificationSession(current, company) ? "continue" : "startNew";
}

/**
 * Leads on from the link of a finished session to the company's verification as it
 * stands, by the same rule as asking to verify the company again: its open session
 * is continued, or a new one is started. Refused when the link leads on to nothing.
 */
export async function continueVerificationFromSession(
  companyVerificationLogId: string
): Promise<{ log: CompanyVerificationLog; verificationUrl: string; created: boolean }> {
  const log = await getCompanyVerificationLog(companyVerificationLogId);
  if (!log) {
    throw new UserFacingError("Company verification log not found");
  }
  const company = await getCompanyById(log.companyId);
  if (!company) {
    throw new UserFacingError("Company not found");
  }
  const followUp = await getVerificationFollowUp(log, company);
  if (followUp !== "continue" && followUp !== "startNew" && followUp !== "retry") {
    throw new UserFacingError("This verification cannot be continued.");
  }
  return await createCompanyVerificationLog({
    teamId: company.teamId,
    companyId: company.id,
    inheritedReturnUrl: log.returnUrl,
  });
}

/**
 * After a successful identity check, holds the session for support when the
 * company's register, or for a Dutch company its verification payment, does not
 * confirm that the representative may act for the company alone. The session goes
 * to inReview with the reason in its error message, where support finds it and
 * decides it with complete-verification. Support is told once per reason, however
 * often the identity provider reports the result. Resolves to whether the session
 * is held.
 */
export async function holdVerificationForRepresentativeReview(
  {
    log,
    company,
    verificationProofReference,
  }: {
    log: CompanyVerificationLog;
    company: Company;
    verificationProofReference: string;
  },
  dependencies: {
    findReview: typeof findRepresentativeReview;
    notifySupport: typeof notifySupportOfRepresentativeReview;
    refreshPayment: (log: CompanyVerificationLog) => ReturnType<typeof refreshVerificationPayment>;
  } = {
    findReview: findRepresentativeReview,
    notifySupport: notifySupportOfRepresentativeReview,
    refreshPayment: (log) => refreshVerificationPayment(log),
  }
): Promise<boolean> {
  const representative = { firstName: log.firstName ?? "", lastName: log.lastName ?? "" };
  // Mollie's webhook may not have brought a payment's outcome yet.
  const payment = await dependencies.refreshPayment(log);
  const finding = await dependencies.findReview(company, representative, { verificationPayment: payment });
  if (!finding) {
    return false;
  }
  const changed = await db
    .update(companyVerificationLog)
    .set({ status: "inReview", verificationProofReference, errorMessage: finding })
    .where(
      and(
        eq(companyVerificationLog.id, log.id),
        or(
          ne(companyVerificationLog.status, "inReview"),
          isNull(companyVerificationLog.errorMessage),
          ne(companyVerificationLog.errorMessage, finding)
        )
      )
    )
    .returning({ id: companyVerificationLog.id });
  if (changed.length > 0) {
    await dependencies.notifySupport({
      company,
      sessionId: log.id,
      representativeName: `${representative.firstName} ${representative.lastName}`,
      finding,
      payment,
    });
  }
  return true;
}

export async function submitIdentityForm(
  companyVerificationLogId: string,
  log: CompanyVerificationLog,
  company: Company,
  firstName: string,
  lastName: string,
  mandateAccepted: boolean,
  countrySpecific?: VerificationCountrySpecific | null,
): Promise<string> {
  if (log.status !== "opened") {
    throw new UserFacingError("This verification has already been submitted.");
  }

  // Identifiers may have changed since the link was created; the mandate the
  // representative signs lists them, so they have to be ones the SMP registers.
  await assertCompanyIdentifiersAllowed(company, await getTeamExtension(company.teamId));

  // Companies filed with Arratech sign a mandate, and their identity check is
  // what signs it, so it has to be accepted before we hand over to Didit.
  const mandateRequired = await requiresArratechKycReview(company);
  if (mandateRequired && !mandateAccepted) {
    throw new UserFacingError("The mandate has to be signed before the identity check can start.");
  }

  // Who may act for the company, where its country's register says so.
  const { firstName: effectiveFirstName, lastName: effectiveLastName } = await checkRepresentative(company, { firstName, lastName });
  // A missing workflow setting fails here, before the session is claimed.
  getDiditWorkflowId(company.country);

  return submitVerificationIdentity({
    company,
    firstName: effectiveFirstName,
    lastName: effectiveLastName,
    mandateRequired,
    mandateAccepted,
    countrySpecific,
  }, {
    claimOpenedSubmission: async snapshot => db.transaction(async tx => {
      // The mandate and country rules above were checked against this company; a
      // country change holds its row for update, so the claim waits for one in
      // progress and is refused once the company is no longer the one checked.
      const current = await lockCompanyRow(tx, company.id, 'share');
      if (!current || !sameCompanyIdentity(current, company)) {
        throw new UserFacingError('The company changed while submitting. Please reload the page and try again.');
      }
      const rows = await tx.update(companyVerificationLog)
        .set({ ...snapshot, status: 'idVerificationRequested' })
        .where(and(eq(companyVerificationLog.id, companyVerificationLogId), eq(companyVerificationLog.status, 'opened')))
        .returning({ id: companyVerificationLog.id });
      return rows.length === 1;
    }),
    startIdentityVerification: () => createIdVerificationUrl(companyVerificationLogId, company, {
      firstName: effectiveFirstName,
      lastName: effectiveLastName,
    }),
  });
}

export async function submitPlaygroundVerification(
  companyVerificationLogId: string,
  log: CompanyVerificationLog,
  company: Company,
  outcome: PlaygroundVerificationOutcome
): Promise<FinalizeCompanyVerificationResult> {
  if (log.status === "verified" || log.status === "rejected" || log.status === "error") {
    throw new UserFacingError("This verification has already been completed.");
  }

  return await finalizeCompanyVerification({
    companyVerificationLogId,
    company,
    status: outcome,
    verificationProofReference: outcome === "verified" ? "PLAYGROUND_VERIFIED" : "PLAYGROUND_REJECTED",
  });
}

export async function requestIdVerification(
  companyVerificationLogId: string,
  log: CompanyVerificationLog,
  company: Company
): Promise<string> {
  if (log.status !== "idVerificationRequested") {
    throw new UserFacingError("Verification is not in a state that allows identity verification.");
  }

  return restartVerificationIdentity({
    startIdentityVerification: () => createIdVerificationUrl(companyVerificationLogId, company, {
      firstName: log.firstName,
      lastName: log.lastName,
    }),
    confirmStillPending: async () => {
      const rows = await db.update(companyVerificationLog)
        .set({ status: 'idVerificationRequested' })
        .where(and(eq(companyVerificationLog.id, companyVerificationLogId), eq(companyVerificationLog.status, 'idVerificationRequested')))
        .returning({ id: companyVerificationLog.id });
      return rows.length === 1;
    },
  });
}

async function createIdVerificationUrl(
  companyVerificationLogId: string,
  company: Company,
  expectedDetails?: {
    firstName?: string | null;
    lastName?: string | null;
  }
): Promise<string> {
  const baseUrl = getBaseUrlOrThrow();

  const callbackUrl = `${baseUrl}/company-verification/${companyVerificationLogId}/status`;
  const verificationUrl = await verifyCompany({
    companyVerificationLogId,
    company,
    callback: callbackUrl,
    expectedDetails,
  });
  if (!verificationUrl) {
    throw new UserFacingError("Failed to create verification session");
  }

  return verificationUrl;
}
