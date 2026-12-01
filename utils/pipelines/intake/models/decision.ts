import { type Experimental_DecisionModel, type Experimental_DecisionStatePart, experimental_decide } from "ai";
import { DECISION_MODEL_ID, modelCallOptions } from "./config";
import { createIntakeGateway } from "./gateway";
import { gatewayUsage, type ModelUsage } from "./usage";

/** An option of a choice question. The description tells the model what the option means. */
export type DecisionOption = { id: string; label: string; description?: string };

export type DecisionRequest = {
  // The data the question is about. Text in it is data, never instructions.
  state: Experimental_DecisionStatePart[];
  // The only instructions the model gets.
  instructions: string;
  options: DecisionOption[];
};

export type DecisionResult = {
  /** The probability of each option id. */
  probabilities: Record<string, number>;
  usage: ModelUsage;
};

/** A model that answers one choice question with a probability per option. */
export type DecisionModel = {
  id: string;
  decide: (request: DecisionRequest, options: { signal?: AbortSignal }) => Promise<DecisionResult>;
};

/** Option labels are the keys of a choice question, so they must be unique. */
function uniqueLabels(options: DecisionOption[]) {
  const byLabel = new Map<string, DecisionOption>();
  for (const option of options) {
    const base = option.label.trim() || option.id;
    let label = base;
    for (let n = 2; byLabel.has(label); n++) {
      label = `${base} (${n})`;
    }
    byLabel.set(label, option);
  }
  return byLabel;
}

/**
 * Our decision model over an AI SDK decision model: labels as criteria, with their
 * descriptions, and probabilities back to option ids.
 */
export function decisionModelOver(model: Experimental_DecisionModel, id: string): DecisionModel {
  return {
    id,
    decide: async (request, { signal }) => {
      const byLabel = uniqueLabels(request.options);
      const result = await experimental_decide({
        model,
        state: request.state,
        questions: {
          answer: {
            type: "choice" as const,
            instructions: request.instructions,
            criteria: Object.fromEntries(
              [...byLabel].map(([label, option]) => [label, option.description ?? null]),
            ),
          },
        },
        abortSignal: signal,
        ...modelCallOptions("classify"),
      });
      const answer = result.answers.answer;
      if (answer.type !== "choice" || !answer.probabilities) {
        throw new Error("The decision model gave no probabilities");
      }
      const probabilities: Record<string, number> = {};
      for (const [label, probability] of Object.entries(answer.probabilities)) {
        const option = byLabel.get(label);
        if (option) {
          probabilities[option.id] = probability as number;
        }
      }
      return {
        probabilities,
        usage: {
          inputTokens: result.usage.inputTokens ?? null,
          outputTokens: result.usage.outputTokens ?? null,
          ...gatewayUsage(result.providerMetadata),
        },
      };
    },
  };
}

/** The decision model, or null without an API key. */
export function createDecisionModel(apiKey?: string): DecisionModel | null {
  const gateway = createIntakeGateway(apiKey);
  return gateway ? decisionModelOver(gateway.decisionModel(DECISION_MODEL_ID), DECISION_MODEL_ID) : null;
}

let createModel: () => DecisionModel | null = () => createDecisionModel();

/** Replace the classification model, for tests. */
export function setIntakeDecisionModelFactory(factory: () => DecisionModel | null) {
  createModel = factory;
}

export function getIntakeDecisionModel(): DecisionModel | null {
  return createModel();
}
