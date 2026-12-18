import { UserFacingError } from "@peppol/utils/util";

export class ArratechHttpError extends UserFacingError {
  constructor(readonly status: number, message: string) {
    super(`AT request failed: ${message}`);
  }
}
