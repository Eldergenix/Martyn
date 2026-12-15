import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = await mkdtemp(path.join(os.tmpdir(), "grok-timeline-host-"));
const output = path.join(temporary, "module.mjs");
after(() => rm(temporary, { recursive: true, force: true }));
await build({
  stdin: {
    contents: [
      'export { BackgroundWakes } from "./source/host/extensions/transcript/background-wakes.ts";',
      'export { PendingWakeRearm } from "./source/host/extensions/transcript/pending-wake-rearm.ts";',
      'export { createHostGatewayApi } from "./source/host/host-gateway-api.ts";',
      'export { startGatewayServer } from "./source/host/gateway-server.ts";',
      'export { COORDINATOR_METHOD_TABLE } from "./source/shared/rpc/coordinator.ts";',
      'export { GATEWAY_API_PREFIX, GATEWAY_AUTH_SCHEME } from "./source/shared/gateway-wire.ts";',
      'export { buildTimelineEventWakePrompt } from "./source/shared/sand-timeline-events.ts";',
    ].join("\n"),
    resolveDir: root,
    loader: "ts",
  },
  outfile: output,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  logLevel: "silent",
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
});
const api = await import(pathToFileURL(output).href);
const renamed = name => ({ type: "name-changed", to: name });
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

function fixture(initialProvider = "openai") {
  const state = {
    provider: initialProvider,
    entries: [], nativeRuns: [], runnerRequests: [], errors: [], telemetry: [], updates: [], arrivals: [], activity: [],
    busy: new Set(), gone: new Set(),
    resolveGate: undefined, runGate: undefined,
    resolving: deferred(), enqueued: deferred(), nativeEnded: deferred(),
  };
  const sessions = new Map(["active", "other", "third", "group", "remote", "gone"].map(id => [id, {
    id,
    db: { appendTranscriptEntry: entry => state.entries.push({ agentId: id, entry }) },
  }]));
  const tm = {
    disposed: false,
    sessions: {
      activeSession: sessions.get("active"),
      isAgentGone: id => state.gone.has(id),
      resolveBackgroundSession: async id => {
        if (state.resolveGate) {
          state.resolving.resolve();
          await state.resolveGate.promise;
        }
        if (state.gone.has(id) || !sessions.has(id)) throw new Error("Agent gone");
        return sessions.get(id);
      },
      markActiveSessionArrival: session => state.arrivals.push(session.id),
    },
    groupChat: {
      isGroupSession: session => session.id === "group",
      isRemoteRoomSession: session => session.id === "remote",
    },
    execution: { canExecute: true },
    runnerRegistry: {
      getRunner: session => {
        state.runnerRequests.push(session.id);
        return { run: async (prompt, options) => state.nativeRuns.push({ agentId: session.id, prompt, options }) };
      },
    },
    runLifecycle: {
      runningAgentIds: () => state.busy,
      lastRequestIdBySession: new Map(),
      beginSessionRun: session => state.busy.add(session.id),
      endSessionRun: session => { state.busy.delete(session.id); state.nativeEnded.resolve(); },
      enqueueExclusiveRun: async (_id, run) => {
        state.enqueued.resolve();
        if (state.runGate) await state.runGate.promise;
        await run();
      },
    },
    turnRuntime: { activeRequestPrompts: new Map(), activeRequestSources: new Map() },
    roster: { emitAgentUpdate: async id => state.updates.push(id) },
    trayErrors: { pushError: error => state.errors.push(error) },
    telemetry: { reportAgentError: report => state.telemetry.push(report) },
    appendEntry: entry => state.entries.push({ agentId: "active", entry }),
    sessionStore: { markSessionActivity: session => state.activity.push(session.id) },
  };
  tm.pendingWakes = new api.PendingWakeRearm(tm);
  const wakes = new api.BackgroundWakes(tm, () => state.provider);
  return { state, tm, wakes, take: (limit = 32, excludeAgentIds = []) => wakes.takeRoutedTimelineEventWakes({ limit, excludeAgentIds }) };
}

test("desktop providers retain/coalesce timeline entries without asking the VM runner for provider keys", async () => {
  for (const provider of ["openai", "openrouter", "codex", "claude-code"]) {
    const f = fixture(provider);
    f.tm.execution.canExecute = false;
    await f.wakes.recordTimelineEvent("active", renamed("Planner"));
    await f.wakes.recordTimelineEvent("active", { type: "automation-changed", action: "updated", automationName: "Inbox watch" });
    const [wake] = await f.take();
    assert.deepEqual(Object.keys(wake).sort(), ["agentId", "prompt", "runToken", "wakeId"]);
    assert.equal(wake.agentId, "active");
    assert.match(wake.wakeId, /^timeline-event-/);
    assert.match(wake.prompt, /Renamed to Planner/);
    assert.match(wake.prompt, /Updated automation "Inbox watch"/);
    assert.match(wake.prompt, /reply directly.*\[\[NO_UPDATE\]\]/);
    assert.doesNotMatch(wake.prompt, /SendMessage/);
    assert.equal(f.state.entries.length, 2);
    assert.ok(f.state.entries.every(({ entry }) => entry.kind === "event"));
    assert.deepEqual(f.state.runnerRequests, []);
    assert.deepEqual(await f.take(), []);
    await f.wakes.finishRoutedTimelineEventWake({ runToken: wake.runToken, status: "ok", delivered: false });
    assert.deepEqual(f.state.arrivals, []);
    assert.deepEqual(f.state.activity, []);
    assert.deepEqual(f.state.errors, []);
    f.wakes.dispose();
  }
});

test("concurrent claims reserve before session resolution and consume only one coalesced batch", async () => {
  const f = fixture();
  f.wakes.queueEventWake("active", renamed("First"));
  f.state.resolveGate = deferred();
  const first = f.take();
  await f.state.resolving.promise;
  assert.deepEqual(await f.take(), []);
  f.wakes.queueEventWake("active", renamed("Second"));
  f.state.resolveGate.resolve();
  const [wake] = await first;
  assert.match(wake.prompt, /First[\s\S]*Second/);
  assert.deepEqual(await f.take(), []);
  // The first response may be lost. A later notice still has its own claim and
  // token; neither the consumed batch nor its provider call is replayed.
  f.wakes.queueEventWake("active", renamed("Third"));
  const [later] = await f.take();
  assert.notEqual(later.wakeId, wake.wakeId);
  assert.notEqual(later.runToken, wake.runToken);
  assert.match(later.prompt, /Third/);
  assert.doesNotMatch(later.prompt, /First|Second/);
  f.wakes.dispose();
});

test("drain respects capacity and busy exclusions and drops gone/group/remote sessions", async () => {
  const f = fixture();
  for (const id of ["active", "group", "remote", "gone", "other", "third"]) f.wakes.queueEventWake(id, renamed(id));
  f.state.gone.add("gone");
  f.state.busy.add("active");
  assert.deepEqual((await f.take(1, ["other"])).map(wake => wake.agentId), ["third"]);
  assert.deepEqual([...f.wakes.pendingEventWakes.keys()], ["active", "other"]);
  f.state.busy.clear();
  assert.deepEqual((await f.take(1)).map(wake => wake.agentId), ["active"]);
  assert.deepEqual((await f.take(1)).map(wake => wake.agentId), ["other"]);
  for (const id of ["group", "remote", "gone"]) await f.wakes.recordTimelineEvent(id, renamed("Ignored"));
  assert.deepEqual(f.state.entries, []);
  await assert.rejects(f.wakes.takeRoutedTimelineEventWakes({ limit: 1, excludeAgentIds: ["../invalid"] }), /Malformed/);
  f.wakes.dispose();
});

test("issued completion tokens settle once and mark activity only for delivered output", async () => {
  const f = fixture();
  for (const id of ["active", "other", "third"]) f.wakes.queueEventWake(id, renamed(id));
  const [active, other, failed] = await f.take();
  await f.wakes.finishRoutedTimelineEventWake({ runToken: active.runToken, status: "ok", delivered: true });
  await f.wakes.finishRoutedTimelineEventWake({ runToken: other.runToken, status: "ok", delivered: true });
  const finishError = { runToken: failed.runToken, status: "error", detail: "Selected desktop provider is unavailable", delivered: false };
  const settled = await Promise.allSettled([
    f.wakes.finishRoutedTimelineEventWake(finishError),
    f.wakes.finishRoutedTimelineEventWake(finishError),
  ]);
  assert.equal(settled.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(settled.filter(result => result.status === "rejected").length, 1);
  assert.deepEqual(f.state.arrivals, ["active"]);
  assert.deepEqual(f.state.activity, ["other"]);
  assert.deepEqual(f.state.errors, [{ agentId: "third", title: "Timeline event follow-up failed", detail: finishError.detail }]);
  assert.equal(f.state.telemetry.length, 1);
  assert.equal(f.state.telemetry[0].source, "event");
  assert.deepEqual(f.state.updates, ["active", "other", "third"]);
  await assert.rejects(f.wakes.finishRoutedTimelineEventWake({ runToken: "never-issued", status: "ok", delivered: true }), /not issued/);
  assert.equal(f.state.arrivals.length, 1);
  f.wakes.dispose();
});

test("Cursor keeps the native hidden/silence-allowed wake and can consume notices queued before a provider switch", async () => {
  const f = fixture("cursor");
  const event = renamed("Native");
  await f.wakes.recordTimelineEvent("active", event);
  await f.state.nativeEnded.promise;
  assert.deepEqual(f.state.nativeRuns, [{
    agentId: "active",
    prompt: api.buildTimelineEventWakePrompt([event]),
    options: { hidden: true, isSilenceAllowed: true },
  }]);
  assert.match(f.state.nativeRuns[0].prompt, /reply with SendMessage/);
  assert.deepEqual(await f.take(), []);
  f.state.provider = "openai";
  f.wakes.queueEventWake("other", renamed("Queued"));
  f.state.nativeEnded = deferred();
  f.state.provider = "cursor";
  assert.deepEqual(await f.take(), []);
  await f.state.nativeEnded.promise;
  assert.equal(f.state.nativeRuns[1].agentId, "other");
  assert.match(f.state.nativeRuns[1].prompt, /Queued/);
  f.wakes.dispose();
});

test("a provider switch while a native wake waits for its run queue restores it to desktop routing", async () => {
  const f = fixture("cursor");
  f.state.runGate = deferred();
  f.tm.pendingWakes.enqueuePendingWake(f.wakes.pendingEventWakes, "active", [renamed("Hot switch")]);
  const revival = f.wakes.reviveForEvents("active");
  await f.state.enqueued.promise;
  f.state.provider = "openai";
  f.state.runGate.resolve();
  await revival;
  assert.deepEqual(f.state.nativeRuns, []);
  const [wake] = await f.take();
  assert.match(wake.prompt, /Hot switch/);
  assert.deepEqual(await f.take(), []);
  f.wakes.dispose();
});

test("take/finish cross the existing authenticated gateway and production host API dispatch", async () => {
  const f = fixture();
  const manager = {
    takeRoutedTimelineEventWakes: args => f.wakes.takeRoutedTimelineEventWakes(args),
    finishRoutedTimelineEventWake: args => f.wakes.finishRoutedTimelineEventWake(args),
  };
  const host = api.createHostGatewayApi({
    extensions: { api: id => id === "transcript" ? manager : {} },
    hostEvents: { emit() {} },
    decorateForeverBoxStatus: value => value,
    getHealth: () => ({ isBusy: false }),
    kickstartIfPending: async () => false,
    requestDiskSaverAudit: async () => false,
    releaseAgentBox: async () => {},
    handleDesktopMcpAuthCompletion: async () => {},
    forgetLocalToolPermission() {},
  });
  assert.deepEqual(api.COORDINATOR_METHOD_TABLE.takeRoutedTimelineEventWakes, { args: "object", reply: "array" });
  assert.deepEqual(api.COORDINATOR_METHOD_TABLE.finishRoutedTimelineEventWake, { args: "object", reply: "void" });
  const server = await api.startGatewayServer({
    api: host, authToken: "timeline-test-auth", port: 0,
    subscribe: () => () => {}, getHealth: () => ({ isBusy: false }), startedAt: 0,
  });
  const request = (method, body, authorized = true) => fetch(`http://127.0.0.1:${server.port}${api.GATEWAY_API_PREFIX}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(authorized ? { authorization: `${api.GATEWAY_AUTH_SCHEME} timeline-test-auth` } : {}) },
    body: JSON.stringify(body),
  });
  try {
    f.wakes.queueEventWake("active", renamed("Authenticated"));
    const blocked = await request("takeRoutedTimelineEventWakes", { limit: 1, excludeAgentIds: [] }, false);
    assert.equal(blocked.status, 401);
    const accepted = await request("takeRoutedTimelineEventWakes", { limit: 1, excludeAgentIds: [] });
    assert.equal(accepted.status, 200);
    const [wake] = await accepted.json();
    assert.match(wake.prompt, /Authenticated/);
    const completed = await request("finishRoutedTimelineEventWake", { runToken: wake.runToken, status: "ok", delivered: true });
    assert.equal(completed.status, 200);
    assert.deepEqual(f.state.arrivals, ["active"]);
    assert.deepEqual(await (await request("takeRoutedTimelineEventWakes", { limit: 1, excludeAgentIds: [] })).json(), []);
  } finally { await server.close(); f.wakes.dispose(); }
});

test("disposal during asynchronous admission leaves no claim or native wake to execute", async () => {
  const f = fixture();
  f.wakes.queueEventWake("active", renamed("Stopped"));
  f.state.resolveGate = deferred();
  const claiming = f.take();
  await f.state.resolving.promise;
  f.wakes.dispose();
  f.state.resolveGate.resolve();
  assert.deepEqual(await claiming, []);
  assert.deepEqual(await f.take(), []);
  assert.equal(f.wakes.pendingEventWakes.size, 0);
  assert.deepEqual(f.state.runnerRequests, []);
});
