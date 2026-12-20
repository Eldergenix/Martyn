// One attempt per task. The server receives no tests. Generated source is sent
// as data to a fresh VM and never interpreted by a host shell or host Python.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { readFile, writeFile, mkdir, rename, open, mkdtemp, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { adapterID, check, prompt, embedded, Agent, suite, protocolID, settings } from "./sandbox.mjs";

const {values: args} = parseArgs({options: {
  runtime: {type: "string"}, scale: {type: "string"}, out: {type: "string"}, adapter: {type: "string"}, before: {type: "string"}, suite: {type: "string"},
}});
const mlx = args.runtime === "pte-mlx";
const scale = Number(args.scale ?? 1);
if (args.scale && (!mlx || !args.adapter || ![1, 0.5, 0.25, 0.125].includes(scale)))
  throw Error("Scale applies only to the PTE LoRA adapter.");
if (!args.out || !["gguf", "executorch", "pte-mlx"].includes(args.runtime) || (args.adapter && args.runtime === "executorch"))
  throw Error("Use --runtime gguf|executorch|pte-mlx --out file.json [--suite original|development|heldout] [--adapter adapter.gguf] [--before baseline.json]");
const result = resolve(args.out);
await mkdir(dirname(result), { recursive: true, mode: 0o700 });
const read = async path => JSON.parse(await readFile(path, "utf8"));
const cases = await suite(args.suite);
const gguf = args.runtime === "gguf", model = gguf ? "glimmer" : "glimmer_1_5";
const root = join(homedir(), "Library/Application Support/Nullwright/gguf");
const worker = fileURLToPath(new URL("../glimmer_pte.py", import.meta.url));
const base = mlx ? join(homedir(), ".cache/huggingface/hub/models--meta-models--Muse-Glimmer-1.5-30B-ExecuTorch/snapshots/e290bb1556dce9ffc4d90b19ee819ea3b5ad89f9/metal-int4-text/model.pte") : gguf ? process.env.MARTYN_TRAINER_MODEL : join(homedir(), "Applications/Muse Glimmer 1.5/.venv/bin/muse-inference");
if (!base) throw Error("Set MARTYN_TRAINER_MODEL to the local Glimmer GGUF.");
const library = process.env.MARTYN_TRAINER_LLAMA;
const binary = mlx ? process.env.MARTYN_TRAINER_PYTHON : gguf ? join(library ? dirname(library) : join(root, "llama-b13489"), "llama-server") : base;
if (!binary) throw Error("Set MARTYN_TRAINER_PYTHON for PTE LoRA inference.");
const port = gguf ? "18448" : "18447", url = "http://127.0.0.1:" + port;
const opts = mlx ? ["-I", worker, "--model", base, ...(args.adapter ? ["--adapter", resolve(args.adapter), "--scale", String(scale)] : [])] : gguf
  ? ["-m", resolve(base), "--offline", "--no-webui", "--alias", model, "--parallel", "1", "--ctx-size", "8192",
    "--jinja", "--reasoning-effort", "low", ...(args.adapter ? ["--lora", resolve(args.adapter)] : [])]
  : ["serve", "--concurrency", "1", "--context", "8192", "--prefix-cache-entries", "0", "--kv-storage", "q4_gs32_zpf16"];

const protocol = await protocolID(cases, model, base, binary, mlx ? worker : undefined);
const adapter = args.adapter ? await adapterID(args.adapter) : null;
const previous = args.before ? await read(args.before) : null;
if (previous && (previous.protocol !== protocol || (!embedded && previous.adapter) || previous.runs.length !== cases.length ||
    previous.runs.some((row, i) => row.id !== cases[i].id) || resolve(args.before) === result))
  throw Error("Use a complete compatible baseline and a different output path.");
const report = await read(result).catch(error => {
  if (error.code !== "ENOENT") throw error;
  return {protocol, suite: args.suite ?? "original", runtime: args.runtime, model, settings, adapter, started: new Date(), runs: []};
});
if (report.protocol !== protocol || report.adapter !== adapter || report.runtime !== args.runtime ||
    (mlx && args.adapter && report.loaded && report.loaded[0]?.scale !== scale) || report.runs.some((r, i) => r.id !== cases[i].id))
  throw Error("Choose an unused result path for the new model or task set.");

async function save() {
  await writeFile(result + ".tmp", JSON.stringify(report, null, 2) + "\n", {mode: 0o600});
  await rename(result + ".tmp", result);
}
const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => stop.abort());

// Desktop GGUF evaluations have a private Unix socket. Muse requires loopback TCP.
let dispatcher;
async function request(path, body, ms = 3000) {
  const response = await fetch(url + path, {
    dispatcher, redirect: "error", signal: AbortSignal.any([stop.signal, AbortSignal.timeout(ms)]),
    ...(body && {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)}),
  });
  if (!response.ok) throw Error("Local inference failed with status " + response.status);
  return response.json();
}

async function run() {
  if (!mlx && (!embedded || !gguf) && await fetch(url + "/v1/models", {signal: AbortSignal.timeout(2000), redirect: "error"}).then(() => true, () => false))
    throw Error("The private benchmark port is already in use.");
  const logs = await open(result + ".log", "a", 0o600);
  const dir = mlx || embedded && gguf ? await mkdtemp("/tmp/martyn-benchmark-") : undefined;
  const socketPath = dir && join(dir, "model.sock");
  if (socketPath) dispatcher = new (Agent ?? (await import("undici")).Agent)({socketPath});
  const address = socketPath ? [mlx ? "--socket" : "--host", socketPath] : ["--host", "127.0.0.1", "--port", port];
  const server = spawn(binary, [...opts, ...address], {
    env: {HOME: homedir(), PATH: process.env.PATH, HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", TMPDIR: process.env.TMPDIR},
    stdio: ["ignore", logs.fd, logs.fd],
  });
  const exited = new Promise(res => server.once("close", res));
  let failed;
  server.on("error", error => { failed = error; });
  try {
    await logs.close();
    const start = Date.now();
    for (;;) {
      stop.signal.throwIfAborted();
      if (failed || server.exitCode !== null || server.signalCode || Date.now() - start > 180000)
        throw failed ?? Error("Local server failed to start. Check " + result + ".log");
      const models = await request("/v1/models").catch(() => null);
      if (models?.data?.some(m => m.id === model)) break;
      await sleep(500);
    }
    if (gguf) {
      const loaded = await request("/lora-adapters");
      if (args.adapter ? loaded.length !== 1 || loaded[0].path !== resolve(args.adapter) || loaded[0].scale !== 1 : loaded.length)
        throw Error("Unexpected active adapter.");
      report.loaded = loaded.map(({scale}) => ({scale}));
    } else if (mlx) {
      const log = await readFile(result + ".log", "utf8");
      if (!log.split("\n").includes("Model: " + base)) throw Error("Unexpected Glimmer PTE.");
      const loaded = await request("/lora-adapters");
      const sha = args.adapter && createHash("sha256").update(await readFile(args.adapter)).digest("hex");
      if (!Array.isArray(loaded) || (sha ? loaded.length !== 1 || loaded[0].sha256 !== sha ||
          loaded[0].scale !== scale || loaded[0].pairs !== 417 : loaded.length)) throw Error("Unexpected PTE adapter.");
      report.loaded = loaded;
      report.snapshot = base.split("/snapshots/")[1];
    } else {
      // The launcher can select different ExecuTorch exports. Match its actual
      // snapshot across phases, without recording a private home directory.
      const snapshot = async file => {
        const log = await readFile(file + ".log", "utf8");
        const matches = [...log.matchAll(/^Model: .*?\/snapshots\/([^\n]+\.pte)$/gm)];
        if (!matches.length || matches.some(m => m[1] !== matches[0][1]))
          throw Error("Could not establish a single ExecuTorch snapshot.");
        return matches[0][1];
      };
      report.snapshot = await snapshot(result);
      if (previous && (previous.snapshot ?? await snapshot(args.before)) !== report.snapshot)
        throw Error("The ExecuTorch snapshot changed between runs.");
    }
    for (const task of cases.slice(report.runs.length)) {
      // Persist the first answer before starting the guest. A VM startup failure
      // must not obtain a second, possibly better, completion for this case.
      if (!report.pending) {
        const start = Date.now();
        const response = await request("/v1/chat/completions", {
          model, ...settings, messages: [{role: "user", content: prompt(task)}],
        }, 290000);
        const elapsed = Date.now() - start;
        const choice = response.choices?.[0];
        if (!choice) throw Error("No completion.");
        const plain = (choice.message?.content || "").trim();
        const source = /^\x60{3}(?:python|py)?\s*\n([\s\S]*?)\n\x60{3}$/i.exec(plain)?.[1] ?? plain;
        report.pending = {id: task.id, elapsed, completionTokens: response.usage?.completion_tokens,
          finish: choice.finish_reason, source};
        await save();
      }
      const attempt = report.pending;
      if (attempt.id !== task.id) throw Error("Saved attempt does not match the next case.");
      const test = await check(task, attempt.source, stop.signal);
      const passed = attempt.finish === "stop" && test.passed;
      report.runs.push({...attempt, passed, exit: test.exitCode, error: test.stderr.trim().slice(-600)});
      delete report.pending;
      await save();
      console.log(task.id, passed ? "PASS" : "FAIL", attempt.elapsed + "ms", attempt.finish);
    }
  } finally {
    if (server.pid && server.exitCode === null && !server.signalCode) {
      server.kill("SIGTERM");
      const force = setTimeout(() => server.kill("SIGKILL"), 12000);
      await exited;
      clearTimeout(force);
    }
    await dispatcher?.destroy();
    if (dir) await rm(dir, {recursive: true, force: true});
  }
}
if (report.runs.length < cases.length) await run();
const total = rows => rows.filter(r => r.passed).length;
report.passed = total(report.runs);
if (previous) {
  const diff = pass => report.runs.filter((r, i) => r.passed === pass && previous.runs[i].passed !== pass).map(r => r.id);
  report.paired = {
    baseline: total(previous.runs), gained: diff(true), lost: diff(false),
    percentagePointChange: 100 * (report.passed - total(previous.runs)) / cases.length,
  };
}
await save();
console.log(report.runtime, report.passed + "/" + cases.length, report.paired ?? "");
