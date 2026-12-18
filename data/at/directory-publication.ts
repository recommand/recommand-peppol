import { UserFacingError } from "@peppol/utils/util";

export type PdPublishResult = {
  succeeded?: string[];
  failed?: Array<{ id: string; error?: { code?: number | string; message?: string } }>;
};

const ALREADY_PUBLISHED = 1149;
const NOT_YET_PUBLISHABLE = 2402;

/** Onboarding retries these outcomes during activation. Other callers see the refusal. */
export class DirectoryPublicationPendingError extends UserFacingError {}

/**
 * The provider reports each participant's outcome inside an HTTP 200 response.
 * Wait for acceptance of this participant's request. The listing itself is asynchronous.
 */
export function assertPublished(result: PdPublishResult | null | undefined, participantId: string): void {
  const failure = result?.failed?.find((item) => item.id === participantId);
  if (!failure) {
    if (result?.succeeded?.includes(participantId)) return;
    throw new DirectoryPublicationPendingError("Peppol Directory publication was not confirmed. Please retry.");
  }

  const code = Number(failure.error?.code);
  if (code === ALREADY_PUBLISHED) return;
  if (code === NOT_YET_PUBLISHABLE) {
    throw new DirectoryPublicationPendingError(
      "Peppol Directory publication is pending (2402). Please retry when the participant is ready."
    );
  }
  throw new UserFacingError(
    `Peppol Directory publication was refused (${failure.error?.code ?? "no code"}): ${failure.error?.message ?? "no reason given"}`
  );
}
