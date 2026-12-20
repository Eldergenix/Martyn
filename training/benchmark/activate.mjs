// Local, opt-in activation. Only publish immutable copies after validating the
// actual adapter, backend and all paired VM reports. No project can supply paths.
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [profile, ggufDir, pteDir] = process.argv.slice(2);
const root = fileURLToPath(new URL("../../.build/glimmer-activation/", import.meta.url));
const pointer = join(root, "current.json");
if (profile === "--disable" && !ggufDir) {
  await rm(pointer, {force: true});
  console.log("Installed Glimmer selection disabled. Project checkpoints retained.");
  process.exit(0);
}
const promoted = profile === "--promoted";
if (!profile || !ggufDir || process.argv.length > 5 || (promoted && pteDir))
  throw Error("Use activate.mjs PROFILE GGUF_REPORTS [PTE_MLX_REPORTS], --promoted JOB_DIRECTORY or --disable");
const { adapterID, corpus, prompt, hash, suite, protocolID, loadModule } = await import("./sandbox.mjs");
const { trainerConfig, compareCoding, assessTraining } = await loadModule("agentTrainer");
const config = await trainerConfig();
if (!config?.llama) throw Error("Choose the original Glimmer model, trainer Python and llama.cpp.");
const read = async path => JSON.parse(await readFile(path, "utf8"));
const sha = data => createHash("sha256").update(data).digest("hex");
const taskKey = value => sha(value.toLowerCase().trim().replace(/\s+/g, " "));
// Sharing project weights across the checkout is a separate, explicit action.
// The daemon can only select a checkpoint for its own project and pin set.
const job = promoted ? await read(join(ggufDir, "outcome.json")) : await read(join(profile, "result.json"));
const location = promoted ? await realpath(ggufDir) : job.directory;
const directory = join(location, "adapter");
const home = promoted ? resolve(location, "../../../..") : resolve(profile);
if (!/^\.ide-agent\/training\/[a-f0-9]{64}\/[a-f0-9-]{36}\/adapter$/.test(relative(home, directory)) ||
    (promoted && (location !== job.directory || join(dirname(location), job.id) !== location)))
  throw Error("Select a local Martyn training result.");
const path = join(directory, "adapter.gguf");
const adapter = await adapterID(path);
const sha256 = sha(await readFile(path));
const evaluation = await read(join(location, "evaluation.json"));
const meta = await read(join(directory, "martyn.json"));
const model = await stat(config.model, { bigint: true });
const signature = sha([await realpath(config.model), model.size, model.mtimeNs].join(":"));
if (job.status !== "promoted" || !assessTraining(evaluation, job.heldOut).accepted ||
    meta.base !== signature || meta.rank !== 8 || meta.alpha !== 16 || meta.layers !== 52 ||
    Object.keys(meta.updates.default.deltaNorms).length !== 417)
  throw Error("The model or adapter does not match an accepted training run.");

let seed, trained;
if (promoted) {
  const { version } = await read(pointer);
  if (!/^[a-f0-9]{64}$/.test(version)) throw Error("Invalid installed version.");
  const manifest = await readFile(join(root, version, "selection.json"), "utf8");
  if (sha(manifest) !== version) throw Error("Installed selection changed.");
  seed = JSON.parse(manifest);
  const head = await read(join(dirname(location), "current.json"));
  if (!seed.pte || seed.identity !== config.identity || head.id !== job.id || head.previous ||
      !evaluation.accepted || !evaluation.requireCodingGain || evaluation.seed !== version ||
      evaluation.parent !== seed.sha256 || evaluation.sha256 !== sha256 || sha256 === seed.sha256)
    throw Error("Choose a current, coding-verified promotion directly descended from the installed pair.");
  const samples = (await readFile(join(location, "samples.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  if (samples.length !== job.samples || samples.some(row => row.adapter !== "default" ||
      seed.protected.includes(row.group) || seed.protected.includes(taskKey(row.prompt))))
    throw Error("Expected separate, verified single-agent training samples.");
  trained = [...new Set([...seed.trained, ...samples.map(row => taskKey(row.prompt))])];
} else {
  const decision = await read(join(profile, "coding-evaluation.json"));
  const dataset = await corpus(true);
  trained = dataset.filter(item => !item.validation).map(item => taskKey(prompt(item)));
  if (!decision.accepted || !decision.textAccepted || decision.adapter !== adapter ||
      !decision.gained.length || decision.lost.length || job.samples !== trained.length ||
      (await read(join(profile, "dataset.json"))).digest !== hash(dataset))
    throw Error("The dataset or coding results do not match the evaluated run.");
}

const snapshot = "e290bb1556dce9ffc4d90b19ee819ea3b5ad89f9/metal-int4-text/model.pte";
const source = join(homedir(), ".cache/huggingface/hub/models--meta-models--Muse-Glimmer-1.5-30B-ExecuTorch/snapshots", snapshot);
const worker = fileURLToPath(new URL("../glimmer_pte.py", import.meta.url));
let pteScale, gains = 0;
const guards = [], protectedTasks = new Set();
for (const [runtime, folder, names] of [
  ["gguf", ggufDir, ["original", "development", "heldout"]],
  ["pte-mlx", pteDir, ["original", "heldout"]],
]) {
  if (!promoted && !folder) continue;
  const mlx = runtime === "pte-mlx";
  for (const name of names) {
    const cases = await suite(name);
    const prefix = promoted ? name : await stat(join(folder, name + "-base.json")).then(() => name, error => {
      if (mlx || name === "original" || error.code !== "ENOENT") throw error;
      return name === "development" ? "dev" : "fresh";
    });
    const prior = promoted ? seed.guards.find(g => g.runtime === runtime && g.suite === name)?.baseline
      : await read(join(folder, prefix + "-base.json"));
    const after = await read(promoted ? join(location, runtime + "-" + name + ".json") : join(folder, prefix + "-adapter.json"));
    const protocol = mlx ? await protocolID(cases, "glimmer_1_5", source, config.python, worker)
      : await protocolID(cases, "glimmer", config.model, join(dirname(config.llama), "llama-server"));
    if (prior?.runtime !== runtime || prior.protocol !== protocol || (!promoted && prior.adapter !== null) || after.adapter !== adapter ||
        (mlx && ((promoted ? seed.pte.snapshot : prior.snapshot) !== snapshot || after.snapshot !== snapshot || after.loaded?.[0]?.sha256 !== sha256)))
      throw Error("Mismatched model or adapter for " + runtime + " " + name);
    const result = compareCoding(prior, after, cases.map(item => item.id));
    if (mlx) {
      pteScale ??= after.loaded[0].scale;
      if (pteScale !== after.loaded[0].scale) throw Error("Use one PTE LoRA strength for all suites.");
    }
    gains += result.gained.length;
    if (result.lost.length || (!promoted && !mlx && name === "heldout" && !result.gained.length))
      throw Error("Selection unchanged. Check " + runtime + " " + name + " for regressions " + result.lost.join(", "));
    console.log(runtime, name, result.prior, "→", result.candidate, "of", result.total, "· no lost passes");
    // Persist only identifiers and verdicts. A project must never train on
    // generated benchmark code, test output or hidden assertions.
    for (const row of cases) for (const text of [row.prompt, prompt(row)]) protectedTasks.add(taskKey(text));
    guards.push({runtime, suite: name, baseline: {runtime, protocol, adapter, loaded: after.loaded,
      runs: after.runs.map(({id, passed, exit, finish}) => ({id, passed, exit, finish}))}});
  }
}
if (promoted && (!gains || guards.length !== seed.guards.length)) throw Error("No complete coding gain for this pair.");
const pte = (promoted || pteDir) && await stat(source);
const selection = JSON.stringify({identity: config.identity, sha256, trained, protected: [...protectedTasks], guards,
  ...(pte && {pte: {snapshot, scale: pteScale, size: pte.size, mtimeMs: pte.mtimeMs}})}, null, 2);
const version = sha(selection);
await mkdir(root, { recursive: true, mode: 0o700 });
const dest = join(root, version);
const staging = await mkdtemp(join(root, ".install-"));
try {
  for (const name of ["adapter.gguf", "martyn.json"]) await copyFile(join(directory, name), join(staging, name));
  await writeFile(join(staging, "selection.json"), selection, {mode: 0o600, flag: "wx"});
  try { await rename(staging, dest); }
  catch (error) { if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error; }
  if (sha(await readFile(join(dest, "adapter.gguf"))) !== sha256 || sha(await readFile(join(dest, "selection.json"))) !== version)
    throw Error("The installed files changed. Selection unchanged.");
  if (promoted && ((await read(pointer)).version !== evaluation.seed ||
      (await read(join(dirname(location), "current.json"))).id !== job.id))
    throw Error("The active checkpoint changed while installing.");
  const temp = join(root, randomUUID());
  await writeFile(temp, JSON.stringify({ version }), {mode: 0o600, flag: "wx"});
  await rename(temp, pointer);
  console.log("Activated", sha256, pte ? "for GGUF and ExecuTorch weights via MLX" : "for GGUF");
} finally { await rm(staging, { recursive: true, force: true }); }
