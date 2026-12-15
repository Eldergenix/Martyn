import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

let temporary, combine;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-routine-harnesses-"));
  const outfile = path.join(temporary, "harnesses.mjs");
  await build({ entryPoints: ["source/node-agent-coordinator/praxa-routine-harnesses.ts"], outfile,
    bundle: true, format: "esm", platform: "node", logLevel: "silent" });
  combine = (await import(pathToFileURL(outfile).href)).combinePraxaRoutineHarnesses;
});
after(async () => rm(temporary, { recursive: true, force: true }));
const signal = new AbortController().signal;

test("Scheduled retains native and legacy routines and surfaces blocked permission", async () => {
  const harness = (automation, count, state) => ({ dispose() {}, async dispatch(method) {
    return { handled: true, value: method === "getBackgroundAutomationStatus"
      ? { activeRoutineCount: count, state } : [{ agentId: "chat", automation }] };
  } });
  const routines = combine(harness({ id: "native" }, 2, "waiting"), harness({ id: "legacy" }, 1, "blocked"));
  for (const method of ["listAllAutomations", "listAllAutomationDefinitions"]) {
    assert.deepEqual((await routines.dispatch(method, {}, signal)).value.map(row => row.automation.id), ["native", "legacy"]);
  }
  const status = (await routines.dispatch("getBackgroundAutomationStatus", {}, signal)).value;
  assert.equal(status.activeRoutineCount, 3);
  assert.equal(status.enabled, true);
  assert.equal(status.state, "blocked");
});

test("chat routine writes use exactly one harness and dispose both owners", async () => {
  const calls = [], disposed = [];
  const platform = { async dispatch(method, args) { calls.push(["native", method]); return { handled: args.id === "new", value: "native" }; }, dispose() { disposed.push("native"); } };
  const legacy = { async dispatch(method) { calls.push(["legacy", method]); return { handled: true, value: "legacy" }; }, dispose() { disposed.push("legacy"); } };
  const routines = combine(platform, legacy);
  assert.equal((await routines.dispatch("createAgentAutomation", { id: "new" }, signal)).value, "native");
  assert.equal(calls.length, 1);
  assert.equal((await routines.dispatch("updateAgentAutomation", { id: "old" }, signal)).value, "legacy");
  assert.deepEqual(calls.slice(1), [["native", "updateAgentAutomation"], ["legacy", "updateAgentAutomation"]]);
  routines.dispose(); assert.deepEqual(disposed, ["native", "legacy"]);
});

test("a failed routine catalog cannot become a successful partial Scheduled list", async () => {
  const routines = combine({ async dispatch() { return { handled: true, value: [] }; }, dispose() {} },
    { async dispatch() { throw new Error("legacy unavailable"); }, dispose() {} });
  await assert.rejects(routines.dispatch("listAllAutomations", {}, signal), /legacy unavailable/);
});
