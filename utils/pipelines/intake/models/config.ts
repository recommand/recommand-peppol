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
 * the content of every document but a scan with structured output, and makes the first
 * repair.
 */
export const EXTRACTION_MODEL_ID = "google/gemini-3.8-flash";
/**
 * The escalation model: stronger and about 2.7 times more expensive per token than the
 * standard model. It reads a scan, and another document only when the standard model
 * could not: an output without lines, an output that still does not parse after the
 * first repair, or a quantity that the standard model was not sure of.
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
  providerOptions: {
    gateway: { zeroDataRetention: true },
    // Gemini thinks at a high level by default: 3000 to 6500 thinking tokens for one order,
    // which made a call cost more than half of a call of the escalation model. Only a
    // Google model reads these options.
    google: { thinkingConfig: { thinkingLevel: "low" } },
  },
} as const;

/**
 * What a model call is for. The attempt row records it, so the cost of each part of
 * intake can be told apart: `repair` corrects a previous output, `reread` reads the
 * document again without one.
 */
export type ModelCallPurpose = "classify" | "split" | "extract" | "repair" | "reread";

/**
 * `MODEL_CALL_OPTIONS` with the gateway tags of a call: `intake`, and its purpose. The
 * gateway's spend report can group by them, which gives a total to check the attempt
 * rows against.
 */
export function modelCallOptions(purpose: ModelCallPurpose) {
  return {
    ...MODEL_CALL_OPTIONS,
    providerOptions: {
      ...MODEL_CALL_OPTIONS.providerOptions,
      gateway: { ...MODEL_CALL_OPTIONS.providerOptions.gateway, tags: ["intake", `intake:${purpose}`] },
    },
  };
}
