import type { BenchmarkDetails, PublicRank } from "../../shared/benchmarks.js";
import { object } from "./models.js";

const root = "https://benchlm.ai/api/data/";
const published = new Map<string, PublicRank>();

async function read(path: string) {
  const response = await fetch(root + path, {
    credentials: "omit", redirect: "error", signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("BenchLM data unavailable.");
  return object(await response.json());
}

function rows(value: unknown) {
  return Array.isArray(value) ? value.map(object) : [];
}
function text(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 180) : "";
}
function number(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}
function identity(row: Record<string, unknown>) {
  return text(row.creator) + "/" + text(row.model);
}

export async function benchmarkRanks(): Promise<PublicRank[]> {
  const [board, pricing] = await Promise.all([
    read("leaderboard?limit=200"), read("pricing").catch(() => ({ models: [] })),
  ]);
  const prices = new Map(rows(pricing.models).map(item => [identity(item), item]));
  const next = new Map<string, PublicRank>();
  for (const row of rows(board.models)) {
    const name = text(row.model);
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const rank = number(row.rank);
    const score = number(row.overallScore);
    if (!slug || !rank || score === undefined || score > 100) continue;
    const price = prices.get(identity(row));
    const categories = Object.fromEntries(Object.entries(object(row.categoryScores))
      .filter((entry): entry is [string, number] => number(entry[1]) !== undefined && Number(entry[1]) <= 100));
    next.set(slug, { categories,
      slug, name, creator: text(row.creator), rank, score, estimated: row.evidenceStatus === "estimated",
      context: text(price?.contextWindow) || undefined, input: number(row.inputPrice) ?? number(price?.inputPrice),
      output: number(row.outputPrice) ?? number(price?.outputPrice), updated: text(board.lastUpdated),
    });
  }
  if (!next.size) throw new Error("No BenchLM rankings available.");
  published.clear();
  for (const [slug, rank] of next) published.set(slug, rank);
  return [...published.values()];
}

export async function benchmarkDetails(slug: string): Promise<BenchmarkDetails> {
  // Only request IDs derived from the public feed. Never forward local aliases or endpoint names.
  const rank = published.get(slug);
  if (!rank) throw new Error("This model has no published ranking.");
  const data = await read("benchmarks?model=" + slug);
  const model = object(data.model);
  if (model.model !== rank.name || model.creator !== rank.creator) throw new Error("Model data unavailable.");
  const categories = rows(data.categories).flatMap(c => {
    const score = number(c.score);
    return score === undefined || score > 100 || !text(c.label) ? [] :
      [{ name: text(c.label), score, rank: number(c.rank), total: number(c.total) }];
  });
  const results = rows(data.benchmarks).flatMap(b => !text(b.name) || !text(b.formatted) ? [] : [{
    name: text(b.name), category: text(b.categoryLabel), value: text(b.formatted),
    verification: text(b.verificationLabel), bugHunt: b.key === "bug-hunt-bench",
  }]);
  // Keep the requested Bug Hunt result visible above the fold in the desktop dialog.
  results.sort((a, b) => Number(b.bugHunt) - Number(a.bugHunt));
  return { categories, results, updated: text(data.lastUpdated) };
}
