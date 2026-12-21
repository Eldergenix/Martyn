import type { Model } from "./nullwright.js";

// Each entry describes a single model response. Keep the historical amount
// even when the active model or its published price changes.
export type CostEntry = (
  | { kind: "reported" | "estimated"; usd: number }
  | { kind: "subscription"; equivalent?: number }
  | { kind: "free" | "unknown" }
) & { tokens?: { input: number; cached?: number; output?: number; written?: number } };
export type RecordCost = (entry: CostEntry) => void;

const amount = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;

// Adds the input and cached input tokens a provider reports. Cache reads are part of input,
// not additional tokens or a reliable discount.
export function meteredCost(model: Model, usage: Record<string, unknown>): CostEntry {
  const cost = responseCost(model, usage);
  const input = usage.prompt_tokens ?? usage.input_tokens;
  if (!amount(input) || !Number.isSafeInteger(input)) return cost;
  const detail = usage.prompt_tokens_details ?? usage.input_tokens_details;
  const cached = detail && typeof detail === "object" && "cached_tokens" in detail ? detail.cached_tokens : undefined;
  const output = usage.completion_tokens ?? usage.output_tokens;
  return { ...cost, tokens: { input,
    ...(amount(output) && Number.isSafeInteger(output) && { output }),
    ...(amount(cached) && Number.isSafeInteger(cached) && cached <= input && { cached }) } };
}

export function responseCost(model: Model, usage: Record<string, unknown>): CostEntry {
  if (model.provider === "openrouter" && amount(usage.cost)) return { kind: "reported", usd: usage.cost };
  if (amount(usage.cost_usd)) return { kind: "reported", usd: usage.cost_usd };
  const input = usage.prompt_tokens ?? usage.input_tokens;
  const output = usage.completion_tokens ?? usage.output_tokens;
  if (amount(input) && amount(output) && amount(model.inputPrice) && amount(model.outputPrice)) {
    const usd = (input * model.inputPrice + output * model.outputPrice) / 1_000_000;
    if (amount(usd)) return { kind: "estimated", usd };
  }
  return { kind: "unknown" };
}

type TurnCost = { status: string; costs?: CostEntry[]; inherited?: boolean };

export function sessionCost(turns: TurnCost[]) {
  let reported = 0, estimated = 0, equivalent = 0;
  let priced = 0, estimates = 0, plans = 0, equivalents = 0, free = 0, unknown = 0, pending = 0;
  // Only responses whose provider reported cached tokens count toward the cache share.
  let inputTokens = 0, cacheInput = 0, cachedTokens = 0;
  for (const turn of turns) {
    if (turn.inherited) continue;
    if (turn.status === "pending") pending++;
    else if (!turn.costs?.length) unknown++;
    for (const entry of turn.costs ?? []) {
      if (entry.tokens) {
        inputTokens += entry.tokens.input;
        if (entry.tokens.cached !== undefined) { cacheInput += entry.tokens.input; cachedTokens += entry.tokens.cached; }
      }
      switch (entry.kind) {
        case "reported": priced++; reported += entry.usd; break;
        case "estimated": estimates++; estimated += entry.usd; break;
        case "subscription":
          plans++;
          if (amount(entry.equivalent)) { equivalents++; equivalent += entry.equivalent; }
          break;
        case "free": free++; break;
        case "unknown": unknown++; break;
      }
    }
  }
  return { total: reported + estimated, reported, estimated, equivalent, priced, estimates, plans, equivalents, free, unknown, pending,
    inputTokens, cacheInput, cachedTokens };
}
