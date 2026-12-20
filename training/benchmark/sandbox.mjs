import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";

export async function version(file) {
  const { size, mtimeMs } = await stat(file);
  return [size, mtimeMs];
}
export const hash = x => createHash("sha256").update(JSON.stringify(x)).digest("hex");
export async function adapterID(path) {
  const digest = createHash("sha256").update(await readFile(path)).digest("hex");
  return hash([await version(path), digest]);
}

// Share the exact inference prompt and the VM procedure across all disjoint sets.
export const prompt = row => "Implement this Python 3.13 function. Return only valid Python source with the given signature. Use the standard library only. No examples, explanations or test code.\n" + row.signature + "\n" + row.prompt;
export async function suite(name = "original") {
  if (!["original", "development", "heldout"].includes(name)) throw Error("Unknown coding suite.");
  const path = name === "original" ? "cases.json" : `dataset/${name}.json`;
  return JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
}
// Only training and assessment call this. Inference reads one suite and
// passes only the signature and task description to the model.
export async function corpus(expanded) {
  const examples = JSON.parse(await readFile(new URL("examples.json", import.meta.url), "utf8"));
  if (expanded) {
    for (const name of ["journal", "records"]) {
      const rows = JSON.parse(await readFile(new URL(`dataset/${name}.json`, import.meta.url), "utf8"));
      for (const row of rows) {
        if (row.validation || !row.source || row.domain !== name) throw Error("Invalid training source " + row.id);
        examples.push(row);
      }
    }
    // Refuse direct leakage across training, text validation, development,
    // the original regression suite and the fresh test set.
    const all = [...examples, ...await suite("development"), ...await suite("original"), ...await suite("heldout")];
    const normalize = text => text.trim().toLowerCase().replace(/\s+/g, " ");
    for (const field of ["id", "signature", "prompt", "tests", "solution"]) {
      const values = all.map(r => field === "solution" ? r.answer ?? r.reference : r[field]).filter(Boolean).map(normalize);
      if (new Set(values).size !== values.length) throw Error("Duplicate " + field + " in the coding dataset.");
    }
  }
  return examples;
}

// Expose the function to the assertions, but never leak imports or fixtures
// from checks.py into the generated module's global namespace.
export const grade = `python3 -I -c 'import sys,json,ast
p=json.load(sys.stdin)
tree=ast.parse(p["source"])
assert any(isinstance(n,ast.FunctionDef) and n.name==p["function"] for n in tree.body)
scope={}
exec(compile(tree,"submission.py","exec"),scope)
name=p["function"]
exec(compile(p["tests"],"checks.py","exec"),{name:scope[name]})
print("MARTYN_CHECKS_FINISHED")'`;

export const settings = Object.freeze({ temperature: 0, reasoning_effort: "low", max_tokens: 768, stream: false });
export async function protocolID(cases, model, base, binary, worker) {
  return hash([cases, cases.map(prompt), settings, grade, model, await version(base), await version(binary),
    ...(worker ? [hash(await readFile(worker, "utf8"))] : [])]);
}

export async function loadModule(entry) {
  const {build} = await import("esbuild");
  const code = await build({
    entryPoints: ["source/electron-main/nullwright/" + entry + ".ts"],
    platform: "node", bundle: true, write: false, format: "esm",
    // AgentTrainer resolves ../training/ relative to the Electron main bundle.
    define: {__dirname: JSON.stringify(resolve("source"))},
  });
  return import("data:text/javascript;base64," + Buffer.from(code.outputFiles[0].contents).toString("base64"));
}

export const embedded = process.env.MARTYN_BENCHMARK_RUNTIME === "bundled";
const runtime = embedded ? (await import("./runtime.cjs")).default : await loadModule("agentVM");
export const Agent = runtime.Agent;
const {runVMHook, vmStatus} = runtime;
const state = await vmStatus();
if (!state.ready) throw Error(state.detail);
export async function check(task, source, signal) {
  const fn = task.signature.match(/^def (\w+)\(/)[1];
  const test = await runVMHook(grade, {source, tests: task.tests, function: fn}, signal);
  return {...test, passed: test.exitCode === 0 && test.stdout.trimEnd().endsWith("MARTYN_CHECKS_FINISHED")};
}
