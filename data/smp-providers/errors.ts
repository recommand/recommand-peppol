import { UserFacingError } from "@peppol/utils/util";

/**
 * An SMP refused a participant because the SML still points it to another SMP. When
 * that SMP has just removed the participant, this passes by itself once the SML has
 * dropped the entry and resolvers have forgotten it, which takes about a minute.
 */
export class ParticipantClaimedInSmlError extends UserFacingError {
  constructor(message: string) {
    super(message);
    this.name = "ParticipantClaimedInSmlError";
  }
}
