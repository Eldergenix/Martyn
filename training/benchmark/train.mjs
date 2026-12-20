// Train in a new benchmark-only profile. The normal IDE profile is never selected.
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { check, prompt, loadModule, hash, corpus } from "./sandbox.mjs";

if (process.argv.length !== 3 && !(process.argv.length === 4 && process.argv[3] === "--expanded"))
  throw Error("Use node training/benchmark/train.mjs NEW_DIRECTORY [--expanded]");
const home = resolve(process.argv[2]);
const { AgentTrainer, trainerConfig } = await loadModule("agentTrainer");
const config = await trainerConfig();
if (!config?.llama) throw Error("Set MARTYN_TRAINER_MODEL and MARTYN_TRAINER_PYTHON for Glimmer.");
const examples = await corpus(process.argv[3] === "--expanded");
const abort = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => abort.abort());
await mkdir(home, { mode: 0o700 });
const traces = [], pins = [];
for (const row of examples) {
  const test = await check(row, row.answer, abort.signal);
  if (!test.passed) throw Error(row.id + " failed in VM. " + test.stderr);
  if (row.validation) pins.push({id: row.id, prompt: prompt(row), expected: row.answer});
  else traces.push({id: row.id, task: prompt(row), answer: row.answer, domain: row.domain, passed: true});
}
console.log("Verified", traces.length, "training and", pins.length, "validation solutions.");
await writeFile(join(home, "dataset.json"), JSON.stringify({
  digest: hash(examples), training: traces.map(r => r.id), validation: pins.map(r => r.id),
}, null, 2) + "\n", {mode: 0o600});
const report = await new AgentTrainer(home).run("coding-benchmark", traces, "train", abort.signal, pins, {
  id: randomUUID(), trainer: config.identity, current: async () => !abort.signal.aborted,
  progress: stage => console.log(new Date().toISOString(), stage),
});
await writeFile(join(home, "result.json"), JSON.stringify(report, null, 2) + "\n", {mode: 0o600});
console.log(report.status, report.summary);
console.log("Candidate", join(report.directory, "adapter", "adapter.gguf"));
