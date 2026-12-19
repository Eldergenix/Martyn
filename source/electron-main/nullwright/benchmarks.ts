import type { BenchmarkDetails, PublicRank, SecurityScores } from "../../shared/benchmarks.js";
import { object } from "./models.js";
import { localCatalog, makerNames, repoPage, type LocalBenchmarks } from "../../shared/localModels.js";

const root = "https://benchlm.ai/api/data/";
// Bug Hunt Bench publishes every run as open data (MIT). BenchLM mirrors part of it.
export const bugHuntFeed = "https://bughunt.productcompass.pm/data/benchmark.json";
// BenchLM's Binary Exploitation table, as published markdown. It has no JSON export.
export const binaryExploitTable = "https://benchlm.ai/md/benchmarks/binaryexploitationhijacks.md";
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
export const slugify = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

async function download(url: string, type: "json" | "text") {
  const response = await fetch(url, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("Benchmark data unavailable.");
  return type === "json" ? response.json() as Promise<unknown> : response.text();
}

type SecurityModel = { name: string; creator: string; keys: string[]; scores: SecurityScores };
/** Standard competition ranking: equal scores share a rank. */
function ranked<T>(rows: T[], score: (row: T) => number) {
  const sorted = [...rows].sort((a, b) => score(b) - score(a));
  return sorted.map(row => ({ row, rank: 1 + sorted.findIndex(other => score(other) === score(row)) }));
}

/** Best published Bug Hunt Bench run for each model, ranked by planted bugs fixed. */
export function bugHuntScores(feed: unknown): SecurityModel[] {
  const data = object(feed), meta = object(data.meta);
  const total = number(meta.planted_total) || 105, updated = text(meta.updated);
  const best = new Map<string, Record<string, unknown>>();
  for (const run of rows(data.runs)) {
    const name = text(run.model), fixed = number(run.fixed);
    if (!name || fixed === undefined || fixed > total || run.superseded) continue;
    const held = best.get(name);
    if (!held || fixed > Number(held.fixed)) best.set(name, run);
  }
  return ranked([...best.values()], run => Number(run.fixed)).map(({ row, rank }) => {
    const name = text(row.model), id = text(row.model_id).split(/\s+\/\s+/).filter(Boolean);
    const base = slugify(name);
    const keys = [base, base.replace(/-1-0$/, ""), ...id.map(part => slugify(part.replace(/^[^/]*\//, "")))];
    if (text(row.vendor) === "Anthropic") keys.push("claude-" + base);
    if (text(row.vendor) === "Amazon") keys.push("amazon-" + base.replace(/-1-0$/, ""));
    const runs = number(row.n_runs);
    const setup = [text(row.harness), text(row.effort) && text(row.effort) + " effort",
      runs && runs > 1 ? "mean of " + runs + " runs" : ""].filter(Boolean).join(" · ");
    return { name, creator: text(row.vendor), keys: [...new Set(keys.filter(Boolean))],
      scores: { bugHunt: { fixed: Number(row.fixed), total, rank, models: best.size, setup, updated } } };
  });
}

/** Rows of BenchLM's Binary Exploitation markdown table. */
export function binaryExploitScores(markdown: string): SecurityModel[] {
  const updated = text(markdown.match(/Last updated:\s*([^\n]+)/)?.[1]);
  const found: { name: string; slug: string; creator: string; score: number }[] = [];
  for (const line of markdown.split("\n")) {
    const cells = line.match(/^\|\s*\d+\s*\|\s*\[([^\]]{1,120})\]\(\/models\/([a-z0-9-]{1,120})\)\s*\|\s*([^|]{1,80}?)\s*\|\s*(\d+(?:\.\d+)?)\s*\|/);
    if (cells) found.push({ name: cells[1]!.trim(), slug: cells[2]!, creator: cells[3]!.trim(), score: Number(cells[4]) });
  }
  return ranked(found, row => row.score).map(({ row, rank }) => ({
    name: row.name, creator: row.creator, keys: [row.slug],
    scores: { binaryExploit: { score: row.score, rank, models: found.length, updated } },
  }));
}

let securityCache: { at: number; models: SecurityModel[] } | undefined;
async function securityModels() {
  if (securityCache && Date.now() - securityCache.at < 3_600_000) return securityCache.models;
  const [bugHunt, binary] = await Promise.allSettled([download(bugHuntFeed, "json"), download(binaryExploitTable, "text")]);
  const models = [
    ...(bugHunt.status === "fulfilled" ? bugHuntScores(bugHunt.value) : []),
    ...(binary.status === "fulfilled" ? binaryExploitScores(String(binary.value)) : []),
  ];
  if (models.length) securityCache = { at: Date.now(), models };
  return models;
}

/** Adds security scores to the overall ranks. Models missing from the leaderboard get their own entries. */
export function mergeSecurity(ranks: Map<string, PublicRank>, models: SecurityModel[]) {
  for (const model of models) {
    const slug = model.keys.find(key => ranks.has(key)) ?? model.keys[0]!;
    const entry = ranks.get(slug) ?? { slug, name: model.name, creator: model.creator, estimated: false, categories: {},
      updated: model.scores.bugHunt?.updated ?? model.scores.binaryExploit?.updated ?? "" };
    // Two board rows can land on one model. Keep the higher score of each.
    const held = entry.security ?? {}, next = model.scores;
    const merged: SecurityScores = entry.security = {
      bugHunt: !held.bugHunt || (next.bugHunt && next.bugHunt.fixed > held.bugHunt.fixed) ? next.bugHunt ?? held.bugHunt : held.bugHunt,
      binaryExploit: !held.binaryExploit || (next.binaryExploit && next.binaryExploit.score > held.binaryExploit.score) ? next.binaryExploit ?? held.binaryExploit : held.binaryExploit,
    };
    const hunt = merged.bugHunt;
    if (hunt) entry.categories = { ...entry.categories, bugHunt: Math.round(hunt.fixed / hunt.total * 1000) / 10 };
    ranks.set(slug, entry);
  }
  return ranks;
}

export async function benchmarkRanks(): Promise<PublicRank[]> {
  const [board, pricing, security] = await Promise.all([
    read("leaderboard?limit=200").catch((): Record<string, unknown> => ({ models: [] })), read("pricing").catch(() => ({ models: [] })),
    securityModels().catch(() => []),
  ]);
  const prices = new Map(rows(pricing.models).map(item => [identity(item), item]));
  const next = new Map<string, PublicRank>();
  for (const row of rows(board.models)) {
    const name = text(row.model);
    const slug = slugify(name);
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
  mergeSecurity(next, security);
  if (!next.size) throw new Error("No BenchLM rankings available.");
  published.clear();
  for (const [slug, rank] of next) published.set(slug, rank);
  return [...published.values()];
}

export async function benchmarkDetails(slug: string): Promise<BenchmarkDetails> {
  // Only request IDs derived from the public feed. Never forward local aliases or endpoint names.
  const rank = published.get(slug);
  if (!rank) throw new Error("This model has no published ranking.");
  // Models only on the security boards have no BenchLM page. Their scores come with the rank.
  if (rank.rank === undefined) return { categories: [], results: [], updated: rank.updated };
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

/** Source links BenchLM returned for local catalog models, which the details dialog may open. */
export const localSources = new Set<string>();

/** Public benchmarks for a local catalog model: its BenchLM page, or the results its maker reported. */
const localCache = new Map<string, { at: number; data: Promise<LocalBenchmarks> }>();
/** Settings shows every catalog model's rank at once, so results are kept for an hour. A failure is retried next time. */
export function localBenchmarks(id: string): Promise<LocalBenchmarks> {
  const held = localCache.get(id);
  if (held && Date.now() - held.at < 3600000) return held.data;
  const data = fetchLocalBenchmarks(id);
  localCache.set(id, { at: Date.now(), data });
  data.catch(() => localCache.delete(id));
  return data;
}

async function fetchLocalBenchmarks(id: string): Promise<LocalBenchmarks> {
  // Only catalog slugs reach BenchLM. Never a name the user's runtime reported.
  const entry = localCatalog.find(item => item.id === id);
  if (!entry) throw new Error("Unknown local model.");
  if (!entry.benchlm) {
    const reported = entry.reported;
    return { page: reported?.source.url ?? repoPage(entry), updated: "", categories: [],
      results: reported?.results.map(result => ({ ...result, verification: "Reported by " + makerNames[entry.maker], source: reported.source })) ?? [] };
  }
  const data = await read("benchmarks?model=" + entry.benchlm);
  const model = object(data.model);
  if (text(model.slug) !== entry.benchlm) throw new Error("Model data unavailable.");
  const position = number(model.publicRank), total = number(model.publicRankTotal), score = number(model.publicScore);
  const categories = rows(data.categories).flatMap(c => {
    const value = number(c.score);
    return value === undefined || value > 100 || !text(c.label) ? [] :
      [{ name: text(c.label), score: value, rank: number(c.rank), total: number(c.total) }];
  });
  const results = rows(data.benchmarks).flatMap(b => {
    if (!text(b.name) || !text(b.formatted)) return [];
    // The whole address is checked: a cut-down one could still parse and open somewhere else.
    const source = object(b.source), url = typeof source.url === "string" ? source.url.trim() : "";
    const safe = /^https:\/\/[^\s/?#]+\.[^\s/?#]+[^\s]*$/.test(url) && URL.canParse(url) && url.length <= 180;
    if (safe) localSources.add(url);
    return [{ name: text(b.name), category: text(b.categoryLabel), value: text(b.formatted), verification: text(b.verificationLabel),
      ...(safe && { source: { label: text(source.label) || new URL(url).host, url } }) }];
  });
  return {
    page: "https://benchlm.ai/models/" + entry.benchlm, updated: text(data.lastUpdated), categories, results,
    ...(position && total && score !== undefined && { rank: { position, total, score, estimated: model.evidenceStatus === "estimated" } }),
  };
}

/** Whether the local model dialog may open this link: catalog pages, licenses, BenchLM and the sources it cited. */
export function localLink(url: string) {
  if (typeof url !== "string") return false;
  return localCatalog.some(entry => url === repoPage(entry) || url === entry.license.url || url === entry.reported?.source.url ||
      (entry.benchlm && (url === "https://benchlm.ai/models/" + entry.benchlm || url === "https://benchlm.ai/api/data/benchmarks?model=" + entry.benchlm))) ||
    url === "https://creativecommons.org/licenses/by-nc/4.0/" || localSources.has(url);
}
