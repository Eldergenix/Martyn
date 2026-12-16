import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({
  stdin: { contents: 'export * from "./frontend/src/bounty/models/comparison.ts"; export { hostedModel } from "./source/electron-main/nullwright/models.ts"', resolveDir: process.cwd() },
  platform: "node", bundle: true, write: false, format: "esm",
});
const { compareModels, metrics, within, noLimits, hostedModel } =
  await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

test("model comparisons use category scores, provider price units and explicit free status", () => {
  const ranks = new Map([["sample-one", { score: 80, rank: 3, context: "1.05M", categories: { coding: 88 } }]]);
  const models = [
    hostedModel("openrouter", { id: "org/sample-one", pricing: { prompt: "0.0000015", completion: "0.000002" } }),
    hostedModel("vercel", { id: "lab/unknown", pricing: { input: "-1" } }),
    hostedModel("huggingface", { id: "lab/multi", providers: [
      { status: "live", pricing: { input: 2, output: 5 } }, { status: "live", pricing: { input: 1, output: 6 } },
    ] }),
    hostedModel("vercel", { id: "lab/free", pricing: { input: "0", output: "0" } }),
  ];
  const rows = models.map(model => ({ model, metrics: metrics(model, ranks, "coding") }));
  assert.deepEqual(rows[0].metrics, { rank: 3, score: 88, context: 1050000, input: 1.5, output: 2, free: 0 });
  assert.equal(rows[2].metrics.output, 6);
  const limits = { rank: "3", score: "88", input: "1.5", output: "2" };
  assert.deepEqual(rows.filter(r => within(r.metrics, limits, 1000000, false)), [rows[0]]);
  assert.equal(within(metrics(models[0], ranks, ""), limits, 0, false), false);
  assert.deepEqual(rows.filter(r => within(r.metrics, noLimits, 0, true)), [rows[3]]);
  const sort = (field, desc) => rows.toSorted((a,b) => compareModels(a,b,field,desc));
  assert.deepEqual(sort("input", false), [rows[3], rows[0], rows[2], rows[1]]);
  assert.deepEqual(sort("output", true), [rows[2], rows[0], rows[3], rows[1]]);
  assert.equal(sort("free", true)[0], rows[3]);
  for (const field of ["context", "rank", "score"]) {
    for (const desc of [true, false]) assert.equal(sort(field, desc)[0], rows[0]);
  }
});
