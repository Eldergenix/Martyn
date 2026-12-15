import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-window-readiness-"));
const entry = path.join(temporary, "entry.ts");
await writeFile(entry, [
  ["LoopbackSandBox", "source/host/box/loopback-sand-box.ts"],
  ["createContext", "source/packages/context/core.ts"],
  ["shellExecutorResource", "source/packages/agent-exec/shell.ts"],
].map(([names, file]) => `export { ${names} } from ${JSON.stringify(path.join(root, file))};`).join("\n"));
const output = path.join(temporary, "module.cjs");
await build({ entryPoints: [entry], outfile: output, bundle: true, format: "cjs", platform: "node", target: "node22" });
const { LoopbackSandBox, createContext, shellExecutorResource } = createRequire(import.meta.url)(output);
after(() => rm(temporary, { recursive: true, force: true }));

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function fixture() {
  const commands = [], endpoints = [];
  const displays = new Map();
  let pauseStart, pauseStop, rejectNextStart = false;
  const box = new LoopbackSandBox({ watchdogIntervalMs: 0, operations: {
    ping: async () => ({ outcome: "ok" }),
    protectRemoteAccessor: accessor => accessor,
    createRemoteAccessor: endpoint => {
      endpoints.push(endpoint);
      return { endpoint, get(resource) {
        assert.equal(resource, shellExecutorResource);
        return { execute: async (_ctx, args) => {
          commands.push(args.command);
          const [, label, rawIndex, ownerToken] = /^\/usr\/local\/bin\/(start-window|stop-window) (\d+)(?: (\S+))?$/.exec(args.command);
          const index = Number(rawIndex);
          let stdout = "";
          if (label === "stop-window") {
            if (pauseStop) await pauseStop.promise;
            displays.delete(index);
          }
          else {
            if (pauseStart) await pauseStart.promise;
            if (rejectNextStart) {
              rejectNextStart = false;
              return { result: { case: "success", value: { exitCode: 1, stderr: "X display did not become ready" } } };
            }
            const display = displays.get(index);
            if (display?.alive && ownerToken != null && display.ownerToken !== ownerToken)
              return { result: { case: "success", value: { exitCode: 75, stderr: "owned by a different token" } } };
            stdout = `sand window ${index} ${display?.alive ? "already up" : "ready"} (display :${index}, daemon :${14000 + index})`;
            displays.set(index, { alive: true, ownerToken });
          }
          return { result: { case: "success", value: { exitCode: 0, stderr: "", stdout } } };
        } };
      } };
    },
  } });
  return { box, commands, endpoints, displays,
    pause: () => { pauseStart = deferred(); return pauseStart; },
    failNext: () => { rejectNextStart = true; },
    pauseRelease: () => { pauseStop = deferred(); return pauseStop; },
    ensure: (ownerToken = "agent-a", windowIndex = 6) => box.ensureWindow(createContext(), "shared", windowIndex, ownerToken == null ? {} : { ownerToken }),
  };
}

async function waitForStart(h) {
  for (let turn = 0; h.commands.length === 0 && turn < 20; turn += 1) await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.commands.length, 1);
}

test("concurrent callers share one display startup and retain the assigned display", async () => {
  const h = fixture(), gate = h.pause();
  const first = h.ensure(), second = h.ensure(), third = h.ensure();
  await waitForStart(h);
  gate.resolve();
  const windows = await Promise.all([first, second, third]);
  assert.ok(windows.every(window => window === windows[0]));
  assert.equal(h.commands.length, 1);
  assert.equal(windows[0].windowIndex, 6);
  assert.equal(windows[0].computerUse.endpoint.headers["x-sand-display"], "6");
  assert.equal(windows[0].computerUse.endpoint.headers["x-sand-window-owner"], "agent-a");
});

test("a healthy daemon cannot hide a lost display in a cached connection", async () => {
  const h = fixture();
  const first = await h.ensure();
  h.displays.get(6).alive = false;
  await assert.rejects(h.ensure(), /restarted.*fresh screenshot/);
  assert.equal(h.displays.get(6).alive, true);
  assert.equal(h.commands.length, 2, "cached access still checks the actual display through start-window");
  const recovered = await h.ensure();
  assert.equal(recovered, first);
  assert.equal(recovered.windowIndex, 6);
});

test("a competing owner waits for startup and then receives the ownership refusal", async () => {
  const h = fixture(), gate = h.pause();
  const first = h.ensure("agent-a");
  const other = assert.rejects(h.ensure("agent-b"), /different agent/);
  await waitForStart(h);
  gate.resolve();
  await Promise.all([first, other]);
  assert.deepEqual(h.commands, ["/usr/local/bin/start-window 6 agent-a", "/usr/local/bin/start-window 6 agent-b"]);
  assert.equal(h.displays.get(6).ownerToken, "agent-a");
});

test("failed startup is retryable and unowned windows retain their optional-token support", async () => {
  const h = fixture();
  h.failNext();
  await assert.rejects(h.ensure(), /X display did not become ready/);
  assert.equal((await h.ensure()).windowIndex, 6);
  assert.equal((await h.ensure(null, 7)).windowIndex, 7);
  assert.equal(h.commands.length, 3);
});

test("release waits for an in-flight startup before stopping its display", async () => {
  const h = fixture(), gate = h.pause();
  const first = h.ensure();
  await waitForStart(h);
  const release = h.box.releaseWindow(createContext(), "shared", 6);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.commands.length, 1);
  gate.resolve();
  await Promise.all([first, release]);
  assert.deepEqual(h.commands, ["/usr/local/bin/start-window 6 agent-a", "/usr/local/bin/stop-window 6"]);
  assert.equal(h.displays.has(6), false);
});


test("a new ensure waits for release before starting the same display again", async () => {
  const h = fixture();
  await h.ensure();
  const gate = h.pauseRelease();
  const release = h.box.releaseWindow(createContext(), "shared", 6);
  for (let turn = 0; h.commands.length < 2 && turn < 20; turn += 1) await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.commands.length, 2);
  const ensure = h.ensure();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.commands.length, 2);
  gate.resolve();
  await release;
  const window = await ensure;
  assert.equal(window.windowIndex, 6);
  assert.equal(h.displays.get(6).alive, true);
  assert.deepEqual(h.commands, ["/usr/local/bin/start-window 6 agent-a", "/usr/local/bin/stop-window 6", "/usr/local/bin/start-window 6 agent-a"]);
});
