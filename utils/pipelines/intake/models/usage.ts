import type { LanguageModelUsage } from "ai";

/**
 * What a model call used and what it cost, as its attempt row records it. Null where the
 * SDK or the gateway does not say.
 */
export type ModelUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
  /** Output tokens the model spent thinking, part of `outputTokens`. */
  reasoningTokens?: number | null;
  /** Input tokens read from the provider's prompt cache, part of `inputTokens`. */
  cacheReadTokens?: number | null;
  /** Input tokens written to the provider's prompt cache, part of `inputTokens`. */
  cacheWriteTokens?: number | null;
  /** The cost of the call in USD, as the gateway charges it. */
  costUsd?: number | null;
  /** The gateway's id of the call (`gen_…`), to look the call up in the gateway. */
  generationId?: string | null;
  /** The provider that served the call. */
  provider?: string | null;
};

function finiteNumber(value: unknown): number | null {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) ? number : null;
}

function nonEmptyText(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/**
 * What the AI Gateway reports about a call in `providerMetadata.gateway`: its cost in USD,
 * its generation id, and the provider it routed the call to. The SDK does not type this
 * object, so each value is read with care: the gateway writes the cost as a decimal
 * string.
 */
export function gatewayUsage(providerMetadata: unknown): Pick<ModelUsage, "costUsd" | "generationId" | "provider"> {
  const gateway = record(record(providerMetadata)?.gateway);
  const routing = record(gateway?.routing);
  return {
    costUsd: finiteNumber(gateway?.cost),
    generationId: nonEmptyText(gateway?.generationId),
    provider: nonEmptyText(routing?.finalProvider) ?? nonEmptyText(routing?.resolvedProvider),
  };
}

/** The usage of a language model call, with what the gateway reports about it. */
export function languageModelUsage(usage: LanguageModelUsage, providerMetadata: unknown): ModelUsage {
  return {
    inputTokens: usage.inputTokens ?? null,
    outputTokens: usage.outputTokens ?? null,
    reasoningTokens: usage.outputTokenDetails?.reasoningTokens ?? null,
    cacheReadTokens: usage.inputTokenDetails?.cacheReadTokens ?? null,
    cacheWriteTokens: usage.inputTokenDetails?.cacheWriteTokens ?? null,
    ...gatewayUsage(providerMetadata),
  };
}
