import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

// Loads source/electron-main/nullwright/benchmarks.ts.
const bundle = await build({ entryPoints: ["source/electron-main/nullwright/benchmarks.ts"], platform: "node", bundle: true, write: false, format: "esm" });
const { bugHuntScores, binaryExploitScores, mergeSecurity } =
  await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

const feed = {
  meta: { planted_total: 105, updated: "2026-12-14" },
  runs: [
    { model: "GPT-6.3 Astra", vendor: "OpenAI", model_id: "gpt-6.3-astra", fixed: 64.7, effort: "max", harness: "Codex CLI", n_runs: 3 },
    { model: "GPT-6.3 Astra", vendor: "OpenAI", model_id: "gpt-6.3-astra", fixed: 63.3, effort: "xhigh", harness: "Codex CLI", n_runs: 3 },
    { model: "Fable 5.2", vendor: "Anthropic", model_id: "claude-fable-5-2", fixed: 58, effort: "max", harness: "Claude Code", n_runs: 3 },
    { model: "Ergo 1.0", vendor: "Amazon", model_id: "amazon/ergo-1.0", fixed: 41, effort: "default", harness: "OpenCode 2", n_runs: 3 },
    { model: "Kimi K3.1 Pro", vendor: "Moonshot AI", model_id: "kimi-k3.1-pro", fixed: 36, effort: "max", harness: "Claude Code", n_runs: 1 },
    // Superseded runs and impossible scores are ignored.
    { model: "Kimi K3.1 Pro", vendor: "Moonshot AI", fixed: 99, superseded: "newer run" },
    { model: "Broken", vendor: "X", fixed: 400 },
  ],
};
const table = `# Binary Exploitation Benchmark
- Last updated: December 16, 2026

| Rank | Model | Creator | Score | Who ran it |
|------|-------|---------|-------|-----------|
| 1 | [Claude Mythos 5.2](/models/claude-mythos-5-2) | Anthropic | 148 | Reported by Anthropic |
| 2 | [Claude Opus 5.5](/models/claude-opus-5-5) | Anthropic | 112 | Reported by Anthropic |
| 3 | [Claude Sonnet 5.5](/models/claude-sonnet-5-5) | Anthropic | 48 | Reported by Anthropic |
`;

test("Bug Hunt Bench keeps each model's best current run and ranks by bugs fixed", () => {
  const models = bugHuntScores(feed);
  assert.deepEqual(models.map(m => [m.name, m.scores.bugHunt.fixed, m.scores.bugHunt.rank]),
    [["GPT-6.3 Astra", 64.7, 1], ["Fable 5.2", 58, 2], ["Ergo 1.0", 41, 3], ["Kimi K3.1 Pro", 36, 4]]);
  const astra = models[0].scores.bugHunt;
  assert.equal(astra.setup, "Codex CLI · max effort · mean of 3 runs");
  assert.equal(astra.models, 4);
  assert.ok(models[1].keys.includes("claude-fable-5-2"));
  assert.ok(models[2].keys.includes("amazon-ergo"));
});

test("Binary Exploitation rows come from BenchLM's table with their slugs", () => {
  const rows = binaryExploitScores(table);
  assert.deepEqual(rows.map(r => [r.keys[0], r.scores.binaryExploit.score, r.scores.binaryExploit.rank]),
    [["claude-mythos-5-2", 148, 1], ["claude-opus-5-5", 112, 2], ["claude-sonnet-5-5", 48, 3]]);
  assert.equal(rows[0].scores.binaryExploit.updated, "December 16, 2026");
  assert.deepEqual(binaryExploitScores("<html>no table</html>"), []);
});

test("Security scores join the overall ranks, and missing models get their own entries", () => {
  const overall = new Map([
    ["gpt-6-3-astra", { slug: "gpt-6-3-astra", name: "GPT-6.3 Astra", creator: "OpenAI", rank: 1, score: 91, estimated: false, categories: { coding: 90 }, updated: "x" }],
    ["claude-fable-5-2", { slug: "claude-fable-5-2", name: "Claude Fable 5.2", creator: "Anthropic", rank: 2, score: 90, estimated: false, categories: {}, updated: "x" }],
    ["claude-opus-5-5", { slug: "claude-opus-5-5", name: "Claude Opus 5.5", creator: "Anthropic", rank: 5, score: 85, estimated: false, categories: {}, updated: "x" }],
  ]);
  const ranks = mergeSecurity(overall, [...bugHuntScores(feed), ...binaryExploitScores(table)]);
  const astra = ranks.get("gpt-6-3-astra");
  assert.equal(astra.rank, 1);
  assert.equal(astra.security.bugHunt.fixed, 64.7);
  assert.equal(astra.categories.bugHunt, 61.6);
  assert.equal(astra.categories.coding, 90);
  assert.equal(ranks.get("claude-fable-5-2").security.bugHunt.rank, 2);
  assert.equal(ranks.get("claude-opus-5-5").security.binaryExploit.score, 112);
  // Not on the overall leaderboard: added with no overall rank.
  const kimi = ranks.get("kimi-k3-1-pro");
  assert.equal(kimi.rank, undefined);
  assert.equal(kimi.security.bugHunt.fixed, 36);
  assert.equal(ranks.get("claude-mythos-5-2").security.binaryExploit.rank, 1);
  assert.equal(ranks.get("amazon-ergo") ?? ranks.get("ergo-1-0") ? true : false, true);
});
