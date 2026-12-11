import { UserFacingError } from "@peppol/utils/util";

/**
 * A request the provider answered with an error status. It stays a user-facing
 * error, so an API caller still sees the provider's message, but it keeps the status:
 * an outage or a rate limit (5xx, 429, 408) can pass, so background work retries it,
 * while any other refusal stands until something changes.
 */
export class ArratechRequestError extends UserFacingError {
  readonly retryable: boolean;

  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "ArratechRequestError";
    this.retryable = status >= 500 || status === 429 || status === 408;
  }
}
