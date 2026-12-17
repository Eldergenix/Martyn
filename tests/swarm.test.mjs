import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { contextLimit, turnLimit, modelLabel } from "../source/shared/nullwright.ts";

const bundle = await build({ entryPoints:["frontend/src/bounty/chat/swarm.ts"], bundle:true, write:false, format:"esm" });
const { runSwarm, swarmCalls, eligible, subAgentModel } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const lead = { provider:"claude", id:"claude:a", label:"Planner" };
const worker = { provider:"huggingface", id:"huggingface:router:org/sample", label:"Sample" };
const chat = [{role:"user",content:"Describe this text."}];

test("display names shorten both older thread labels and router names without shortening route IDs", () => {
  assert.equal(modelLabel("huggingface","HuggingFaceTB/SmolLM3-3B · Dedicated"),"SmolLM3-3B");
  assert.equal(modelLabel("huggingface","org/Model"),"Model");
  assert.equal(modelLabel("openrouter","org/Model"),"org/Model");
});

test("500 isolated reviews have distinct assignments, bounded concurrency and an exact approval count", async () => {
  const tasks = new Set();
  let active = 0, max = 0, calls = 0;
  const messages = [{ role:"user",content:"a".repeat(12000) },{ role:"assistant",content:"b".repeat(24000) },
    {role:"user",content:"x".repeat(12000)}];
  const result = await runSwarm(lead, { worker,count:500 }, messages, async (model, lines) => {
    calls++;
    assert.ok(lines.reduce((n,line) => n + line.content.length,0) <= contextLimit);
    assert.ok(lines.at(-1).content.length <= turnLimit);
    if (model === worker) {
      tasks.add(lines.at(-1).content);
      max = Math.max(max, ++active);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      return "a".repeat(5000);
    }
    assert.equal(model,lead);
    return calls === 1 ? "Check clarity\nCheck facts" : "Synthesis";
  },new AbortController().signal,()=>{});
  assert.equal(calls,536);
  assert.equal(calls,swarmCalls(500));
  assert.equal(tasks.size,500);
  assert.equal(max,4);
  assert.equal(result.swarm.replies.length,500);
  assert.equal(result.response,"Synthesis");
});

test("invalid sizes, stop and a provider failure leave no queue running", async () => {
  for (const count of [0,1.5,501]) {
    await assert.rejects(runSwarm(lead,{worker,count},chat,()=>assert.fail(),new AbortController().signal,()=>{}),/reviewers/);
  }
  for (const cancel of [true,false]) {
    const controller = new AbortController();
    let started = 0, settled = 0;
    const run = runSwarm(lead,{worker,count:500},chat,async (model,_,signal) => {
      if (model === lead) return "Check clarity";
      started++;
      try {
        if (started === 4) {
          if (cancel) controller.abort();
          else throw new Error("Provider failure");
        }
        return await new Promise((_,reject) => {
          if (signal.aborted) reject(signal.reason);
          else signal.addEventListener("abort",()=>reject(signal.reason),{once:true});
        });
      } finally { settled++; }
    }, controller.signal,()=>{});
    await assert.rejects(run, cancel ? /abort/i : /Provider failure/);
    assert.equal(started,4);
    assert.equal(settled,4);
  }
});

test("Sub-agents default to Hinoki, then NotHoly Vector Flash 1214, Shade and Pulse, and a saved choice wins", () => {
  const notholy = id => ({ provider:"notholy", id:"notholy:" + id, modelId:id, label:id });
  const [vector, shade, pulse, wraith] = ["notholy-vector-1214", "notholy-shade", "notholy-pulse", "notholy-wraith"].map(notholy);
  const abliteration = { provider:"abliteration", id:"abliteration:abliterated-model-large-v2", label:"Abliterated Large v2" };
  const hinoki = { provider:"hinoki", id:"hinoki:hinoki-offensive", modelId:"hinoki-offensive", label:"Hinoki Offensive One" };
  const shared = { provider:"openrouter", id:"sponsored:free", label:"Free", source:"sponsored" };
  for (const model of [vector, abliteration, hinoki]) assert.ok(eligible(model), model.id);
  assert.ok(!eligible(shared));
  assert.equal(subAgentModel([lead, wraith, pulse, shade, vector, abliteration, hinoki], lead, ""), hinoki);
  assert.equal(subAgentModel([lead, wraith, pulse, shade, vector, abliteration], lead, ""), vector);
  assert.equal(subAgentModel([lead, wraith, pulse, shade, abliteration], lead, ""), shade);
  assert.equal(subAgentModel([lead, wraith, pulse, abliteration], lead, ""), pulse);
  // Without any of the four, another NotHoly model, then Abliteration.
  assert.equal(subAgentModel([lead, abliteration, wraith], lead, ""), wraith);
  assert.equal(subAgentModel([lead, abliteration], lead, ""), abliteration);
  assert.equal(subAgentModel([lead, worker], lead, ""), lead);
  assert.equal(subAgentModel([lead, worker, vector], lead, worker.id), worker);
  // A saved model that is no longer connected falls back to the automatic pick.
  assert.equal(subAgentModel([lead, pulse], lead, "gone:model"), pulse);
});
