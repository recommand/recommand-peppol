import type { Failure } from "@peppol/types/intake";
import type { AttemptStatus } from "@peppol/data/imports/results";
import type { ModelCallPurpose } from "../models/config";
import type { ModelUsage } from "../models/usage";
import { failure, type AttemptStage, type ResultContext } from "../types";

// Answers of the model service that refuse the request itself, such as a file that is
// too large or that the model cannot take. Sending the same request again gives the
// same answer. Other errors (network, timeouts, 408, 429, 5xx, and authentication or
// account errors that an operator can fix) are retried.
const PERMANENT_STATUS_CODES = new Set([400, 413, 415, 422]);

/** A model call that will not succeed on a retry: the result fails at once. */
export class PermanentStageError extends Error {
  constructor(readonly failure: Failure) {
    super(failure.message);
    this.name = "PermanentStageError";
  }
}

/** The HTTP status of a failed call: of an API call error of the SDK, or of a gateway error. */
function statusCodeOf(error: unknown): number | null {
  const statusCode = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof statusCode === "number" ? statusCode : null;
}

/** The gateway's id of a failed call, which a gateway error carries when the call reached a model. */
function generationIdOf(error: unknown): string | null {
  const generationId = (error as { generationId?: unknown } | null)?.generationId;
  return typeof generationId === "string" && generationId !== "" ? generationId : null;
}

/** A call aborted by its own timeout (`MODEL_CALL_TIMEOUT_MS`): the SDK throws the reason of the signal. */
function isTimeout(error: unknown): boolean {
  const named = (value: unknown) => (value as { name?: unknown } | null)?.name === "TimeoutError";
  return named(error) || named((error as { cause?: unknown } | null)?.cause);
}

/** A model call: the stage that makes it, what it is for, and the model it calls. */
export type AttemptCall = { stage: AttemptStage; purpose: ModelCallPurpose; model: string };

/**
 * Run a model call and record it as an attempt of the stage, also when it fails. A result
 * stage records on its result; the split step of `plan` records on the import. The model
 * is known before the call, so a failed attempt names it too; a successful one names the
 * model of its output.
 */
export async function withAttempt<T extends { model: string; usage: ModelUsage }>(
  context: Pick<ResultContext, "recordAttempt">,
  call: AttemptCall,
  run: () => Promise<T>,
): Promise<T> {
  const { stage, purpose } = call;
  const startedAt = new Date();
  const durationMs = () => Date.now() - startedAt.getTime();
  try {
    const result = await run();
    await context.recordAttempt({
      stage,
      purpose,
      model: result.model,
      status: "succeeded",
      startedAt,
      durationMs: durationMs(),
      ...result.usage,
    });
    return result;
  } catch (error) {
    const statusCode = statusCodeOf(error);
    const status: AttemptStatus = isTimeout(error) ? "timed_out" : "failed";
    await context.recordAttempt({
      stage,
      purpose,
      model: call.model,
      status,
      startedAt,
      durationMs: durationMs(),
      statusCode,
      generationId: generationIdOf(error),
      error: error instanceof Error ? error.message : String(error),
    });
    if (statusCode !== null && PERMANENT_STATUS_CODES.has(statusCode)) {
      throw new PermanentStageError(
        failure("input_rejected", "The model service refused the document. Processing it again gives the same answer.", {
          stage,
          statusCode,
        }),
      );
    }
    throw error;
  }
}
