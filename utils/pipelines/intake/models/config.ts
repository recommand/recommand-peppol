// The models of document intake. The ids are pinned: a moving alias could change the
// results without a change here. The thresholds are start values; tune them with the
// attempt rows, because the probabilities are not calibrated.

/**
 * Classifies a PDF from its text layer: Jev from TypeSafe AI, through the Vercel AI
 * Gateway. Jev takes only images as files, so it does not get the PDF itself.
 */
export const DECISION_MODEL_ID = "typesafe-ai/jev-1.14.0";
/**
 * The standard model: it splits a PDF, classifies a PDF without a text layer, extracts
 * the document content with structured output, and makes the first repair. It reads
 * every PDF first.
 */
export const EXTRACTION_MODEL_ID = "anthropic/claude-haiku-5.5";
/**
 * The escalation model: stronger and about 20 times more expensive per token than the
 * standard model. It reads a PDF only when the standard model could not: an output that
 * still does not parse after the first repair, or a scan whose lines the standard model
 * was not sure of.
 */
//
// The structured output of a Claude model is a forced call of a JSON tool. Claude Sonnet
// 5.5 refuses a forced tool call, so the gateway makes the call optional, with the warning
// "toolChoice 'required' is not supported"; the model has called the tool each time.
// Native structured output (`anthropic.structuredOutputMode: "outputFormat"`) needs no
// tool, but it refuses the extraction schemas: they have more than 16 nullable or union
// fields ("Schemas contains too many parameters with union types").
export const ESCALATION_MODEL_ID = "anthropic/claude-sonnet-5.5";

/** Which model a call uses: the standard model, or the escalation model. */
export type IntakeModelTier = "standard" | "escalation";

/** The model id of each tier. */
export const INTAKE_MODEL_IDS: Record<IntakeModelTier, string> = {
  standard: EXTRACTION_MODEL_ID,
  escalation: ESCALATION_MODEL_ID,
};

/** Below this probability for the best type, classification is uncertain. */
export const CLASSIFICATION_THRESHOLD = 0.5;
/** The characters of the text layer that go into the classification state. */
export const CLASSIFICATION_TEXT_LIMIT = 8000;
/**
 * The most repair calls for one extracted document. Each call gets the latest output
 * and the problems found in it. The first uses the standard model; a later call for an
 * output that still does not parse uses the escalation model.
 */
export const MAX_REPAIR_CALLS = 2;
/** A model call that takes longer is aborted and retried later. */
export const MODEL_CALL_TIMEOUT_MS = 2 * 60 * 1000;

/** The gateway's standard variable. Without it, no model is available. */
export const AI_GATEWAY_API_KEY = "AI_GATEWAY_API_KEY";

/** Options of every model call: no retention at the provider, and no retries in the SDK. */
export const MODEL_CALL_OPTIONS = {
  // The worker retries with backoff, so the SDK does not.
  maxRetries: 0,
  providerOptions: { gateway: { zeroDataRetention: true } },
} as const;

/**
 * The effort of each tier: how long the model thinks before it answers. Claude Haiku 5.5
 * defaults to medium; the standard model runs at max for now, and costs more output
 * tokens for it (about four times the thinking on a small question). Measure it against
 * medium and high on real documents before keeping it. The escalation model keeps its
 * default (high).
 */
export const INTAKE_MODEL_EFFORT: Record<IntakeModelTier, "low" | "medium" | "high" | "xhigh" | "max" | null> = {
  standard: "max",
  escalation: null,
};

/** The options of a call of a language model of a tier: `MODEL_CALL_OPTIONS` with its effort. */
export function languageModelCallOptions(tier: IntakeModelTier) {
  const effort = INTAKE_MODEL_EFFORT[tier];
  return {
    ...MODEL_CALL_OPTIONS,
    providerOptions: {
      ...MODEL_CALL_OPTIONS.providerOptions,
      // The gateway passes the options of a provider under its own name.
      ...(effort ? { anthropic: { effort } } : {}),
    },
  };
}
