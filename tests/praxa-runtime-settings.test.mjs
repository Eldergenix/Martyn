import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const root = path.resolve(import.meta.dirname, "..");
const fixtures = await mkdtemp(path.join(tmpdir(), "praxa-runtime-settings-"));
const exportsFile = path.join(fixtures, "runtime.mjs");
await build({ stdin: { contents: `
  export { SandSettingsStore } from ${JSON.stringify(path.join(root, "source/shared/node/settings/sand-settings-store.ts"))};
  export { readPraxaAgentConfiguration } from ${JSON.stringify(path.join(root, "source/shared/node/praxa-agent-client.ts"))};
  export { createMainEdgeHandlers } from ${JSON.stringify(path.join(root, "source/electron-main/main-edge.ts"))};
  export { createCoordinatorResyncChain } from ${JSON.stringify(path.join(root, "source/electron-main/coordinator/coordinator-resync.ts"))};
  export { createCoordinatorMainLegs } from ${JSON.stringify(path.join(root, "source/electron-main/coordinator/coordinator-main-legs.ts"))};
`, resolveDir: root, loader: "ts" }, outfile: exportsFile, bundle: true, platform: "node", format: "esm", target: "node22",
  plugins: [{ name: "unrelated-transports", setup(builder) {
    builder.onResolve({ filter: /^@praxa\/agent-sdk$/ }, () => ({ path: "sdk", namespace: "fixture" }));
    builder.onResolve({ filter: /local-docker-host-connector\.js$/ }, () => ({ path: "docker", namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path: fixture }) => ({ contents: fixture === "sdk"
      ? "export class PraxaApiError extends Error {} export function createPraxaClient() { throw new Error('SDK execution is not part of settings'); }"
      : "const unavailable = () => { throw new Error('E2B must not operate Docker'); }; export const getLocalDockerStatus = unavailable, startLocalDockerBox = unavailable, stopLocalDockerBox = unavailable;" }));
  } }] });
const runtime = await import(pathToFileURL(exportsFile).href);
test.after(() => rm(fixtures, { recursive: true, force: true }));

test("public routing validates its origin and keeps E2B secrets outside settings", () => {
  const stored = { apiUrl: "https://api.example.test/", productId: "praxa-ios", E2B_API_KEY: "never-copy" };
  assert.deepEqual(runtime.readPraxaAgentConfiguration({}, stored), { apiUrl: "https://api.example.test", productId: "praxa-ios" });
  assert.deepEqual(runtime.readPraxaAgentConfiguration({}, undefined), { apiUrl: "https://agent.praxa.io", productId: "praxa-ios" });
  assert.deepEqual(runtime.readPraxaAgentConfiguration({ PRAXA_AGENT_API_URL: "http://127.0.0.1:8787", PRAXA_PRODUCT_ID: "desktop-test" }, stored),
    { apiUrl: "http://127.0.0.1:8787", productId: "desktop-test" });
  for (const apiUrl of ["http://public.example.test", "https://user:token@api.example.test", "https://api.example.test?key=secret", "https://api.example.test#token"]) {
    assert.throws(() => runtime.readPraxaAgentConfiguration({}, { apiUrl, productId: "praxa-ios" }));
  }
});

test("configured Praxa restores its canonical coordinator from every retained runtime mode", () => {
  for (const previousMode of ["remote", "local-docker", "e2b"]) {
    const settingsPath = path.join(fixtures, `canonical-${previousMode}`, "settings.json");
    const settings = new runtime.SandSettingsStore(settingsPath);
    settings.setBoxRuntime(previousMode);
    settings.setPraxaAgentConfiguration({ apiUrl: "https://api.example.test", productId: "praxa-ios" });
    settings.scopeToAccount("existing-account");
    settings.setThemePreference("dark");
    settings.setAgentDefaultModel({ modelId: "preserved-model", maxMode: true, parameters: [] });
    const previous = settings.load();
    assert.equal(previous.praxaRuntimeInitialized, true);
    const reopened = new runtime.SandSettingsStore(settingsPath);
    reopened.initializePraxaRuntime();
    assert.deepEqual(reopened.load(), { ...previous, boxRuntime: "e2b" });
    assert.equal(reopened.getBoxRuntime(), "e2b");
    reopened.scopeToAccount("second-account");
    reopened.initializePraxaRuntime();
    assert.equal(reopened.getBoxRuntime(), "e2b");
    assert.deepEqual(reopened.getPraxaAgentConfiguration(), previous.praxaAgentConfiguration);
  }
});

test("configured Praxa rejects legacy runtime switches before Computer or settings effects", async () => {
  const settingsPath = path.join(fixtures, "canonical-session", "settings.json");
  const settings = new runtime.SandSettingsStore(settingsPath);
  settings.setPraxaAgentConfiguration({ apiUrl: "https://api.example.test", productId: "praxa-ios" });
  settings.scopeToAccount("existing-account");
  settings.initializePraxaRuntime();
  const previous = settings.load();
  let restarts = 0;
  const edge = runtime.createMainEdgeHandlers({ settingsStore: settings, env: {}, boxRecovery: { restartCoordinator() { restarts += 1; } } });
  for (const mode of ["remote", "local-docker"]) {
    assert.throws(() => settings.setBoxRuntime(mode), /Praxa conversations require the Praxa runtime/);
    await assert.rejects(edge.setBoxRuntime({ mode, configuration: { apiUrl: "https://other.example.test", productId: "other-product" } }),
      /Praxa conversations require the Praxa runtime/);
    assert.deepEqual(settings.load(), previous);
  }
  assert.equal(restarts, 0);
  await assert.rejects(readFile(path.join(path.dirname(settingsPath), "praxa-legacy-desktop-owner.json")), { code: "ENOENT" });
});

test("generic settings keep runtime choices until the Praxa application initializes them", async () => {
  const settingsPath = path.join(fixtures, "generic", "settings.json");
  const settings = new runtime.SandSettingsStore(settingsPath);
  settings.setBoxRuntime("local-docker");
  const reopened = new runtime.SandSettingsStore(settingsPath);
  assert.equal(reopened.getBoxRuntime(), "local-docker");
  reopened.setBoxRuntime("remote");
  const edge = runtime.createMainEdgeHandlers({ settingsStore: reopened, env: {}, boxRecovery: { restartCoordinator() {} } });
  assert.equal((await edge.setBoxRuntime({ mode: "remote" })).mode, "remote");
});

test("E2B adoption preserves the old local owner and running Docker import source", async () => {
  const settingsPath = path.join(fixtures, "adoption", "settings.json");
  const settings = new runtime.SandSettingsStore(settingsPath);
  settings.setBoxRuntime("local-docker");
  settings.scopeToAccount("existing-account");
  await writeFile(path.join(path.dirname(settingsPath), "local-docker-vm.json"), "{}");
  let restarts = 0;
  const edge = runtime.createMainEdgeHandlers({ settingsStore: settings, env: {}, boxRecovery: { restartCoordinator() { restarts += 1; } } });
  const result = await edge.setBoxRuntime({ mode: "e2b", configuration: { apiUrl: "https://api.example.test", productId: "praxa-ios" } });
  assert.equal(result.mode, "e2b");
  assert.equal(result.configured, true);
  assert.equal(result.status.ready, false);
  assert.equal(restarts, 1);
  assert.deepEqual(JSON.parse(await readFile(path.join(path.dirname(settingsPath), "praxa-legacy-desktop-owner.json"), "utf8")),
    { version: 1, accountScope: "existing-account" });
});

test("a failed coordinator replacement restores the actual previous mode and public routing", async () => {
  const settingsPath = path.join(fixtures, "rollback", "settings.json");
  const settings = new runtime.SandSettingsStore(settingsPath);
  settings.setBoxRuntime("remote");
  settings.setPraxaAgentConfiguration({ apiUrl: "https://old.example.test", productId: "praxa-ios" });
  const edge = runtime.createMainEdgeHandlers({ settingsStore: settings, env: {}, boxRecovery: { restartCoordinator() { throw new Error("replacement failed"); } } });
  await assert.rejects(edge.setBoxRuntime({ mode: "e2b", configuration: { apiUrl: "https://new.example.test", productId: "praxa-ios" } }), /replacement failed/);
  assert.equal(settings.getBoxRuntime(), "remote");
  assert.deepEqual(settings.getPraxaAgentConfiguration(), { apiUrl: "https://old.example.test", productId: "praxa-ios" });
});

function permissionFixture(name, options = {}) {
  const settings = new runtime.SandSettingsStore(path.join(fixtures, name, "settings.json"));
  settings.setBoxRuntime(options.runtime ?? "e2b");
  settings.scopeToAccount("account-a");
  const state = { generation: 1, runtimeGeneration: 1, departing: false, syncs: [] };
  const echo = () => ({ mcpCustomInstructionsAccountScope: settings.getMcpCustomInstructionsAccountScope(), localToolPermission: settings.getLocalToolPermission() });
  const edge = runtime.createMainEdgeHandlers({ settingsStore: settings, env: {},
    getPermissionPolicyContext: () => ({ accountScope: settings.getMcpCustomInstructionsAccountScope(), generation: state.generation, runtimeGeneration: options.getRuntimeGeneration?.() ?? state.runtimeGeneration, departing: state.departing }),
    readHostSettingsFromBox: options.read ?? (async () => echo()),
    syncHostSettingsToBox: async update => { state.syncs.push(update); return options.sync ? await options.sync(update, settings, state) : echo(); },
  });
  return { settings, state, edge };
}

function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}

test("local permission policy saves real local effect while unavailable host sync remains unconfirmed", async () => {
  const { settings, state, edge } = permissionFixture("policy-offline", { read: async () => { throw new Error("offline"); }, sync: async () => { throw new Error("offline"); } });
  const initial = await edge.getLocalToolPermissionPolicy({});
  assert.equal(initial.choice, "ask");
  assert.equal(initial.hostSync.status, "unconfirmed");
  const saved = await edge.setLocalToolPermissionPolicy({ permission: "always", expectedScopeId: initial.scopeId });
  assert.equal(saved.scopeId, initial.scopeId, "changing permission must not change the account/runtime token");
  assert.equal(saved.localEffect, "applied");
  assert.equal(saved.effectivePermission, "always");
  assert.equal(saved.hostSync.status, "unconfirmed");
  assert.equal(saved.hostSync.permission, null);
  assert.equal(saved.canonicalApprovalPolicy, "server-managed");
  assert.equal(saved.reviewerAvailable, false);
  assert.equal(new runtime.SandSettingsStore(settings.settingsPath).getLocalToolPermission(), "always");
  assert.deepEqual(state.syncs, [{ localToolPermission: "always" }], "settings synchronization does not retry actions or claim a host effect");
});

test("local permission policy respects ceilings and rejects unsupported or unscoped choices before saving", async () => {
  const { settings, state, edge } = permissionFixture("policy-ceiling");
  settings.setLocalToolPermissionCeiling("ask");
  const initial = await edge.getLocalToolPermissionPolicy({});
  const saved = await edge.setLocalToolPermissionPolicy({ permission: "always", expectedScopeId: initial.scopeId });
  assert.equal(saved.choice, "always");
  assert.equal(saved.effectivePermission, "ask");
  assert.equal(saved.ceiling, "ask");
  assert.deepEqual(saved.hostSync, { status: "confirmed", permission: "ask" });
  await assert.rejects(edge.setLocalToolPermissionPolicy({ permission: "approve-for-me", expectedScopeId: initial.scopeId }), /permission-policy-invalid-choice/);
  await assert.rejects(edge.setLocalToolPermissionPolicy({ permission: "never" }), /permission-policy-scope-required/);
  assert.equal(settings.getLocalToolPermissionChoice(), "always");
  assert.equal(state.syncs.length, 1);
});

test("local permission policy fences account transitions before persistence and after host synchronization", async () => {
  const gate = deferred();
  const entered = deferred();
  const { settings, state, edge } = permissionFixture("policy-account-fence", {
    read: async () => ({ mcpCustomInstructionsAccountScope: "account-a", localToolPermission: "always" }),
    sync: async () => { entered.resolve(); await gate.promise; return { mcpCustomInstructionsAccountScope: "account-a", localToolPermission: "always" }; },
  });
  const initial = await edge.getLocalToolPermissionPolicy({});
  const pending = edge.setLocalToolPermissionPolicy({ permission: "always", expectedScopeId: initial.scopeId });
  await entered.promise;
  state.generation += 1;
  settings.scopeToAccount("account-b");
  gate.resolve();
  await assert.rejects(pending, /permission-policy-scope-changed/);
  assert.equal(settings.getLocalToolPermission(), "ask", "the first account's saved access must not remain in the new account");
  await assert.rejects(edge.setLocalToolPermissionPolicy({ permission: "always", expectedScopeId: initial.scopeId }), /permission-policy-scope-changed/);
  assert.equal(state.syncs.length, 1);
  const current = await edge.getLocalToolPermissionPolicy({});
  assert.notEqual(current.scopeId, initial.scopeId);
  assert.equal(current.hostSync.permission, null, "an echo owned by another account cannot confirm the current policy");
});

test("local permission policy serializes saved choices and does not continue queued writes after a generation change", async () => {
  const gate = deferred();
  const entered = deferred();
  const { settings, state, edge } = permissionFixture("policy-queue", { sync: async () => { entered.resolve(); await gate.promise; return { mcpCustomInstructionsAccountScope: "account-a", localToolPermission: "always" }; } });
  const initial = await edge.getLocalToolPermissionPolicy({});
  const first = edge.setLocalToolPermissionPolicy({ permission: "always", expectedScopeId: initial.scopeId });
  await entered.promise;
  const queued = edge.setLocalToolPermissionPolicy({ permission: "never", expectedScopeId: initial.scopeId });
  assert.equal(settings.getLocalToolPermissionChoice(), "always");
  state.generation += 1;
  gate.resolve();
  await assert.rejects(first, /permission-policy-scope-changed/);
  await assert.rejects(queued, /permission-policy-scope-changed/);
  assert.equal(settings.getLocalToolPermissionChoice(), "always", "the queued choice does not cross the generation fence");
  assert.equal(state.syncs.length, 1);
});

test("local permission policy legacy setters return local E2B effect but report unconfirmed legacy host enforcement", async () => {
  const offline = async () => null;
  const local = permissionFixture("policy-legacy-local", { sync: offline });
  assert.equal(await local.edge.setLocalToolPermission({ permission: "always" }), "always");
  const remote = permissionFixture("policy-legacy-remote", { runtime: "remote", sync: offline });
  await assert.rejects(remote.edge.setLocalToolPermission({ permission: "always" }), /permission-policy-runtime-unconfirmed/);
  assert.equal(remote.settings.getLocalToolPermissionChoice(), "always");
  assert.equal(remote.state.syncs.length, 1);
});

test("local permission policy invalidates an old token when a same-account coordinator port is replaced", async () => {
  const ports = runtime.createCoordinatorMainLegs({ onProblem: () => {} });
  const port = () => ({ postMessage() {}, close() {}, on() {}, start() {} });
  ports.adoptPort(port());
  const { settings, state, edge } = permissionFixture("policy-runtime-generation", { getRuntimeGeneration: ports.getGeneration });
  const initial = await edge.getLocalToolPermissionPolicy({});
  const firstGeneration = ports.getGeneration();
  ports.adoptPort(port());
  assert.ok(ports.getGeneration() > firstGeneration);
  await assert.rejects(edge.setLocalToolPermissionPolicy({ permission: "always", expectedScopeId: initial.scopeId }), /permission-policy-scope-changed/);
  assert.equal(settings.getLocalToolPermissionChoice(), "ask");
  assert.equal(state.syncs.length, 0);
  assert.notEqual((await edge.getLocalToolPermissionPolicy({})).scopeId, initial.scopeId);
  const adoptedGeneration = ports.getGeneration();
  ports.revoke();
  assert.ok(ports.getGeneration() > adoptedGeneration);
  ports.dispose();
});

test("queued permission settings do not cross an account generation even when the same account returns", async () => {
  const gate = deferred();
  const entered = deferred();
  const calls = [];
  let generation = 1;
  const resync = runtime.createCoordinatorResyncChain({
    legs: { getHostSettings: async () => ({}), setHostSettings: async update => { calls.push(update); if (update.wait) { entered.resolve(); await gate.promise; } return update; } },
    getMcpCustomInstructionsAccountScope: () => "account-a", getAccountGeneration: () => generation,
    getLocalToolPermission: () => "always",
  });
  const first = resync.pushHostSettings({ wait: true });
  await entered.promise;
  const permission = resync.pushHostSettings({ localToolPermission: "always" });
  const reviewer = resync.pushHostSettings({ autoReviewInstructions: { isEnabled: true, allowInstructions: [], blockInstructions: [] } });
  generation += 2;
  gate.resolve();
  await first;
  assert.equal(await permission, null);
  assert.equal(await reviewer, null);
  assert.deepEqual(calls, [{ wait: true }]);
});
