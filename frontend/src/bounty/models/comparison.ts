import type { PublicRank } from "../../../../source/shared/benchmarks";
import type { Model } from "../../../../source/shared/nullwright";
import { isFree } from "./selection";

export function matchRank(model: Model, index: Map<string, PublicRank>) {
  if (model.provider === "custom") return;
  for (const raw of [model.modelId, model.label]) {
    if (!raw) continue;
    const id = raw.toLowerCase().replace(/^[^/]+\//, "").replace(/^(openai|anthropic|google):\s*/, "")
      .replace(/(:free| \(free\)|\[1m\])$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const result = index.get(id) ?? (model.provider === "claude" && index.get("claude-" + id));
    if (result) {
      if (!result.context && model.context) return { ...result, context: model.context.toLocaleString("en-US") };
      return result;
    }
  }
}

export const scores = [
  { value: "", label: "Overall" }, { value: "agentic", label: "Agentic" }, { value: "coding", label: "Coding" },
  { value: "reasoning", label: "Reasoning" }, { value: "multimodalGrounded", label: "Multimodal" },
  { value: "knowledge", label: "Knowledge" }, { value: "multilingual", label: "Multilingual" },
  { value: "instructionFollowing", label: "Instruction following" }, { value: "math", label: "Math" },
  { value: "bugHunt", label: "Bug Hunt Bench" },
];
export const sortFields = [
  { value: "name", label: "Name" }, { value: "rank", label: "Public rank" },
  { value: "score", label: "Benchmark score" }, { value: "context", label: "Context window" },
  { value: "input", label: "Input cost" }, { value: "output", label: "Output cost" },
  { value: "free", label: "Free models" },
] as const;
export type SortField = typeof sortFields[number]["value"];
export type Limits = { rank: string; score: string; input: string; output: string };
export const noLimits: Limits = { rank: "", score: "", input: "", output: "" };

function tokens(context?: string) {
  const m = context?.replaceAll(",", "").match(/^(\d+(?:\.\d+)?)(K|M)?$/i);
  if (m) return Number(m[1]) * (m[2]?.toUpperCase() === "M" ? 1e6 : m[2] ? 1e3 : 1);
}

export function metrics(model: Model, index: Map<string, PublicRank> | undefined, category: string) {
  const record = index && matchRank(model, index);
  const free = isFree(model);
  return {
    rank: record?.rank, score: category ? record?.categories[category] : record?.score,
    context: model.context ?? tokens(record?.context),
    input: model.source === "dedicated" ? undefined : free ? 0 : model.inputPrice ?? record?.input,
    output: model.source === "dedicated" ? undefined : free ? 0 : model.outputPrice ?? record?.output,
    free: Number(free),
  };
}
type Metrics = ReturnType<typeof metrics>;
export function within(m: Metrics, limits: Limits, minContext: number, free: boolean) {
  if (free && !m.free || minContext && (m.context ?? 0) < minContext) return false;
  return (Object.keys(limits) as (keyof Limits)[]).every(key => {
    if (!limits[key]) return true;
    const value = m[key];
    return value !== undefined && (key === "score" ? value >= Number(limits[key]) : value <= Number(limits[key]));
  });
}

type Row = { model: Model; metrics: Metrics };
export function compareModels(a: Row, b: Row, sort: SortField, descending: boolean) {
  const order = descending ? -1 : 1;
  if (sort !== "name") {
    const x = a.metrics[sort], y = b.metrics[sort];
    if (x !== y) return x === undefined ? 1 : y === undefined ? -1 : order * (x - y);
  }
  const byName = a.model.label.localeCompare(b.model.label) || a.model.id.localeCompare(b.model.id);
  return sort === "name" ? order * byName : byName;
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 6 });
export function describe(m: Metrics, category: string) {
  return [
    m.score !== undefined && (scores.find(s => s.value === category)?.label + " " + m.score + "%"),
    m.input !== undefined && usd.format(m.input) + " in",
    m.output !== undefined && usd.format(m.output) + " out",
  ].filter(Boolean).join(" · ");
}
