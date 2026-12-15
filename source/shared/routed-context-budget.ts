/** Conservative estimate, not a tokenizer or a claim about billed usage. */
export function estimateRoutedTokens(value: unknown): number {
  const text = typeof value === "string" ? value : JSON.stringify(value) ?? "";
  return Math.ceil(new TextEncoder().encode(text).length / 3);
}

export const ROUTED_INPUT_TOKEN_BUDGET = 48_000;
export const ROUTED_OUTPUT_TOKEN_RESERVE = 16_384;
export const ROUTED_TOOL_RESULT_TOKEN_RESERVE = 8_000;
export const ROUTED_HISTORY_MAX_CHARS = 52_000;

/**
 * Reserve instructions, tool schemas, references, output, and tool results before
 * choosing historical text. Call/result and opaque provider items must never be
 * clipped here; this helper only budgets pre-turn conversational history.
 */
export function routedHistoryCharacterBudget(options: {
  instructions?: string;
  toolSchemas?: unknown;
  referenceContext?: string;
} = {}): number {
  const reserved = estimateRoutedTokens(options.instructions ?? "")
    + estimateRoutedTokens(options.toolSchemas ?? [])
    + estimateRoutedTokens(options.referenceContext ?? "")
    + ROUTED_OUTPUT_TOKEN_RESERVE + ROUTED_TOOL_RESULT_TOKEN_RESERVE;
  const available = Math.max(0, ROUTED_INPUT_TOKEN_BUDGET - reserved);
  // A floor retains the current request even for a large catalog. Discovery is
  // responsible for reducing oversized tool catalogs; do not silently erase it.
  // One UTF-16 code unit needs at most three UTF-8 bytes. Use that bound rather
  // than assuming ASCII; multilingual history must fit the same estimate.
  return Math.max(8_000, Math.min(ROUTED_HISTORY_MAX_CHARS, available));
}
