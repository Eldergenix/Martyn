// The benchmark owns a disposable profile. Revoke its text-only selection if
// the paired run failed even one previously solved case, or had no net gain.
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve, relative } from "node:path";
import { adapterID, corpus, hash, loadModule, prompt, protocolID, suite } from "./sandbox.mjs";

const [profile, ...files] = process.argv.slice(2);
if (!profile || ![2,6].includes(files.length))
  throw Error("Use assess.mjs PROFILE BASE AFTER [DEV_BASE DEV_AFTER FRESH_BASE FRESH_AFTER]");
const read = async path => JSON.parse(await readFile(path, "utf8"));
const root = resolve(profile);
const trained = await read(join(root, "result.json"));
const path = join(trained.directory, "adapter", "adapter.gguf");
if (!/^\.ide-agent\/training\/[a-f0-9]{64}\/[a-f0-9-]{36}\/adapter\/adapter\.gguf$/.test(relative(root, path)))
  throw Error("Only a benchmark-local candidate can be assessed.");
const adapter = await adapterID(path);
const { AgentTrainer, compareCoding, assessTraining, trainerConfig } = await loadModule("agentTrainer");
const config = await trainerConfig();
if (!config?.llama) throw Error("Select the local GGUF and llama.cpp used for these runs.");
const expanded = files.length === 6;
const examples = await corpus(expanded);
const pins = examples.filter(r => r.validation).map(r => ({id:r.id, prompt:prompt(r), expected:r.answer}));
if (trained.samples !== examples.length - pins.length || trained.heldOut !== pins.length ||
    (expanded && (await read(join(root, "dataset.json"))).digest !== hash(examples)))
  throw Error("Use the original training data and supply all three paired suites for an expanded run.");
const suites = {};
for (const [i, name] of (expanded ? ["original", "development", "heldout"] : ["original"]).entries()) {
  const cases = await suite(name);
  const prior = await read(files[2*i]), after = await read(files[2*i+1]);
  const protocol = await protocolID(cases, "glimmer", config.model, join(dirname(config.llama), "llama-server"));
  if (prior.adapter !== null || after.adapter !== adapter || prior.protocol !== protocol)
    throw Error("Wrong base, adapter or protocol for " + name);
  suites[name] = { ...compareCoding(prior, after, cases.map(item => item.id)), protocol };
}
const text = await read(join(trained.directory, "evaluation.json"));
// Only gains on the untouched suite count. A regression on any paired
// suite vetoes promotion, even when total passes and teacher-forced loss improve.
const coding = expanded ? suites.heldout : suites.original;
const lost = Object.values(suites).flatMap(row => row.lost);
const {accepted} = assessTraining({...text, coding: {...coding, lost}}, trained.heldOut);
const result = {accepted, textAccepted: text.accepted, gained: coding.gained, lost, protocol: coding.protocol,
  adapter, ...(expanded && {suites})};
const decision = join(root, "coding-evaluation.json");
const existing = await read(decision).catch(error => {
  if (error.code !== "ENOENT") throw error;
});
if (existing && JSON.stringify(existing) !== JSON.stringify(result)) throw Error("A different decision is already recorded.");
if (!existing) {
  if (!accepted && trained.status === "promoted") {
    await new AgentTrainer(root).rollback("coding-benchmark", pins, trained.id);
  }
  await writeFile(decision, JSON.stringify(result, null, 2) + "\n", {mode:0o600, flag:"wx"});
}
console.log(accepted ? "Coding gain verified" : "Inactive", {gained: coding.gained, lost});
