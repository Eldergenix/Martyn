import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-foreground-latency-"));
const outfile = path.join(directory, "latency.mjs");
await build({ stdin: { contents: `
export { createPraxaLocalLatency } from "./source/shared/observability/praxa-send-latency.ts";
export { createPraxaRendererLatency } from "./frontend/src/production/praxa-send-latency.ts";
export { createPraxaRuntimePrewarm } from "./source/node-agent-coordinator/praxa-runtime-prewarm.ts";
export { createPraxaTranscriptLatency } from "./source/node-agent-coordinator/praxa-transcript-latency.ts";
`, resolveDir: process.cwd(), loader: "ts" }, outfile, bundle: true, format: "esm", platform: "node" });
const { createPraxaLocalLatency, createPraxaRendererLatency, createPraxaRuntimePrewarm,
  createPraxaTranscriptLatency } = await import(pathToFileURL(outfile).href);
after(() => rm(directory, { recursive: true, force: true }));
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };

test("monotonic send timing survives wall-clock changes and reports old wall-only captures honestly", async () => {
  const records = []; let wall = 1000, mono = 10;
  const latency = createPraxaLocalLatency({ surface: "renderer", isCurrent: () => true,
    write: record => records.push(record), epochNow: () => wall, monotonicNow: () => mono });
  const token = latency.begin("one-key", "chat", wall, mono);
  wall = 60_000; mono = 20;
  token.mark("renderer-first-text");
  token.mark("renderer-commit", {}, 1500);
  await flush();
  assert.equal(records.find(row => row.stage === "renderer-first-text").elapsedMs, 10);
  assert.equal(records.find(row => row.stage === "renderer-first-text").processElapsedMs, 10);
  assert.equal(records.find(row => row.stage === "renderer-first-text").elapsedClock, "monotonic");
  assert.equal(records.find(row => row.stage === "renderer-commit").elapsedClock, "wall");
  assert.equal(records.find(row => row.stage === "renderer-commit").processElapsedMs, undefined);
  latency.dispose();
});

test("coordinator receipt timings retain local monotonic durations across clock jumps and delayed receipt binding", async t => {
  let wall = 1000, mono = 10;
  t.mock.method(Date, "now", () => wall); t.mock.method(performance, "now", () => mono);
  t.mock.method(console, "info", () => {});
  const records = [], address = { desktopId: "chat", conversationId: "conversation", agentId: "assistant" };
  const latency = createPraxaTranscriptLatency({ assertCurrent() {}, postEvent: (_family, value) => records.push(value) });
  try {
    latency.begin("coordinator-key", "chat", 900); latency.resolved("coordinator-key", address);
    wall = 60_000; mono = 20; latency.mark("coordinator-key", "coordinator-post");
    mono = 30; latency.observePlatform(address, "submission", true);
    // Receipt binding can lag the first SDK event; flush must retain event capture time.
    mono = 50; latency.receipt("coordinator-key", address, { submissionId: "submission" });
    wall = 500; mono = 70; latency.observePlatform(address, "submission", true, "completed");
    await flush();
    assert.equal(records.find(row => row.stage === "coordinator-post").processElapsedMs, 10);
    assert.equal(records.find(row => row.stage === "coordinator-first-text").processElapsedMs, 20);
    assert.equal(records.find(row => row.stage === "coordinator-admission").processElapsedMs, 40);
    assert.equal(records.find(row => row.stage === "coordinator-settled").processElapsedMs, 60);
    assert.equal(records.find(row => row.stage === "coordinator-first-text").elapsedClock, "wall");
    assert.ok(records.every(row => !JSON.stringify(row).includes("coordinator-key")));
  } finally { latency.dispose(); }
});

test("first and final frames match the sent submission and committed streaming state", async () => {
  const records = [], frames = []; let wall = 1000, mono = 10, generation = 1;
  const previousNow = Date.now, previousPerformance = globalThis.performance, previousRaf = globalThis.requestAnimationFrame;
  Date.now = () => wall; globalThis.performance = { now: () => mono };
  globalThis.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
  const latency = createPraxaRendererLatency({ isCurrent: () => true, getGeneration: () => generation, write: row => records.push(row) });
  try {
    const token = latency.begin("fresh-key", "chat", wall, mono);
    token.identity = { nativeSubmissionId: "submission", nativeAgentId: "agent" };
    const rect = { top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100 };
    const row = { dataset: { entryId: "answer" }, textContent: "Actual answer", isConnected: true, getBoundingClientRect: () => rect };
    const container = { isConnected: true, ownerDocument: { visibilityState: "visible" }, querySelectorAll: () => [row], getBoundingClientRect: () => rect };
    const entry = { id: "answer", kind: "send-message", nativeSubmissionId: "submission", nativeAgentId: "agent", streaming: true, message: { content: "Actual answer" } };
    latency.entries("chat", [{ ...entry, historical: true }]);
    latency.rendered("chat", [{ id: "answer", isStreaming: true }], container);
    assert.equal(frames.length, 0);
    wall = 50_000; mono = 25; latency.entries("chat", [entry]);
    mono = 26; latency.rendered("chat", [{ id: "answer", isStreaming: true }], container);
    mono = 30; frames.shift()();
    mono = 40; latency.entries("chat", [{ ...entry, streaming: false, message: { content: "**Complete** answercitesource" } }]);
    latency.rendered("chat", [{ id: "answer", isStreaming: true }], container);
    assert.equal(frames.length, 0, "a terminal event is not a rendered final answer");
    latency.rendered("chat", [{ id: "answer", isStreaming: false, text: "Actual answer" }], container);
    assert.equal(frames.length, 0, "old text under the same ID cannot become the final render");
    latency.rendered("chat", [{ id: "answer", streaming: true, message: { type: "text", content: "**Complete** answer" } }], container);
    assert.equal(frames.length, 0, "the default card projection uses streaming, not isStreaming");
    row.textContent = "Complete answer";
    mono = 45; latency.rendered("chat", [{ id: "answer", streaming: false, message: { type: "text", content: "**Complete** answer" } }], container);
    mono = 50; frames.shift()();
    await flush();
    assert.equal(records.find(row => row.stage === "renderer-visible-frame").elapsedMs, 20);
    assert.equal(records.find(row => row.stage === "renderer-final-visible-frame").elapsedMs, 40);
    assert.ok(records.every(row => row.elapsedClock === "monotonic"));
    generation++; latency.entries("chat", [entry]); await flush();
    assert.equal(records.filter(row => row.stage === "renderer-visible-frame").length, 1);
  } finally { latency.dispose(); Date.now = previousNow; globalThis.performance = previousPerformance; globalThis.requestAnimationFrame = previousRaf; }
});

test("hidden commits retain their timing while later visible frames respect generation and disposal fences", async () => {
  const previousNow = Date.now, previousPerformance = globalThis.performance, previousRaf = globalThis.requestAnimationFrame;
  let wall = 1000, mono = 10;
  Date.now = () => wall; globalThis.performance = { now: () => mono };
  const instances = [];
  try {
    for (const boundary of ["visible", "generation-before-event", "generation-before-frame", "disposed-before-event", "disposed-before-frame"]) {
      const records = [], frames = [], listeners = new Set(); let generation = 1;
      wall = 1000; mono = 10;
      globalThis.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
      const document = { visibilityState: "hidden",
        addEventListener(type, listener) { assert.equal(type, "visibilitychange"); listeners.add(listener); },
        removeEventListener(type, listener) { assert.equal(type, "visibilitychange"); listeners.delete(listener); } };
      const rect = { top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100 };
      const row = { dataset: { entryId: "answer" }, textContent: "Complete answer", isConnected: true, getBoundingClientRect: () => rect };
      const container = { isConnected: true, ownerDocument: document, querySelectorAll: () => [row], getBoundingClientRect: () => rect };
      const latency = createPraxaRendererLatency({ isCurrent: () => true, getGeneration: () => generation, write: record => records.push(record) });
      instances.push(latency);
      latency.begin(`hidden-${boundary}`, "chat", wall, mono).identity = { nativeSubmissionId: "submission", nativeAgentId: "agent" };
      mono = 25; latency.entries("chat", [{ id: "answer", kind: "send-message", nativeSubmissionId: "submission", nativeAgentId: "agent",
        streaming: false, message: { content: "Complete answer" } }]);
      mono = 26; latency.rendered("chat", [{ id: "answer", streaming: false, text: "Complete answer" }], container);
      assert.equal(frames.length, 2, boundary);
      mono = 30; frames.splice(0).forEach(frame => frame());
      await flush();
      assert.equal(records.find(record => record.stage === "renderer-commit").elapsedMs, 16, boundary);
      assert.equal(records.find(record => record.stage === "renderer-final-commit").elapsedMs, 16, boundary);
      assert.equal(records.find(record => record.stage === "renderer-hidden-frame").elapsedMs, 20, boundary);
      assert.equal(records.find(record => record.stage === "renderer-final-hidden-frame").elapsedMs, 20, boundary);
      assert.equal(records.filter(record => record.stage.includes("visible-frame")).length, 0, boundary);

      document.visibilityState = "visible"; mono = 50;
      if (boundary === "generation-before-event") generation++;
      if (boundary === "disposed-before-event") latency.dispose();
      for (const listener of listeners) listener();
      const eventFenced = boundary.endsWith("before-event");
      assert.equal(frames.length, eventFenced ? 0 : 2, boundary);
      if (boundary === "generation-before-frame") generation++;
      if (boundary === "disposed-before-frame") latency.dispose();
      mono = 60; frames.splice(0).forEach(frame => frame());
      await flush();
      const visible = records.filter(record => record.stage.includes("visible-frame"));
      assert.equal(visible.length, boundary === "visible" ? 2 : 0, boundary);
      assert.ok(visible.every(record => record.elapsedMs === 50 && record.elapsedClock === "monotonic"), boundary);
      assert.equal(records.find(record => record.stage === "renderer-commit").elapsedMs, 16, "foregrounding must not rewrite the original commit");
      for (const listener of listeners) listener();
      assert.equal(frames.length, 0, "completed visibility or changed generation must not resample");
      latency.dispose();
      assert.equal(listeners.size, 0, "disposal must detach the document listener");
    }
  } finally {
    for (const latency of instances) latency.dispose();
    Date.now = previousNow; globalThis.performance = previousPerformance; globalThis.requestAnimationFrame = previousRaf;
  }
});

test("foreground warming coalesces calls, never blocks send, and aborts on suspension/disposal", async () => {
  let at = 0, calls = 0, finish; const signals = []; const owner = new AbortController();
  const prewarm = createPraxaRuntimePrewarm({ now: () => at, cooldownMs: 100, timeoutMs: 1000,
    signal: owner.signal, assertCurrent() {}, prepare: signal => {
      calls++; signals.push(signal); return new Promise(resolve => { finish = resolve; });
    } });
  assert.equal(prewarm.request(), undefined);
  prewarm.request(); await flush(); assert.equal(calls, 1);
  prewarm.suspend(); assert.equal(signals[0].aborted, true);
  finish(); await flush(); prewarm.request(); await flush(); assert.equal(calls, 1);
  at = 101; prewarm.request(); await flush(); assert.equal(calls, 2);
  prewarm.dispose(); assert.equal(signals[1].aborted, true);
  finish(); await flush(); at = 300; prewarm.request(); assert.equal(calls, 2);
});

test("a revoked session cannot warm and preparation errors remain best effort", async () => {
  const owner = new AbortController(); let valid = false, calls = 0, at = 0;
  const prewarm = createPraxaRuntimePrewarm({ signal: owner.signal, now: () => at, cooldownMs: 10,
    assertCurrent() { if (!valid) throw new Error("owner changed"); }, prepare: async () => { calls++; throw new Error("offline"); } });
  prewarm.request(); await flush(); assert.equal(calls, 0);
  valid = true; prewarm.request(); await flush(); assert.equal(calls, 1);
  at = 11; owner.abort(); prewarm.request(); await flush(); assert.equal(calls, 1);
  prewarm.dispose();
});
