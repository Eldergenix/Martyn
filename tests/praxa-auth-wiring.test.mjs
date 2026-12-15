import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
async function load(relative) {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-auth-wiring-"));
  const output = path.join(temporary, "module.mjs");
  await build({ entryPoints: [path.join(root, relative)], outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", logLevel: "silent", banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' } });
  return { module: await import(pathToFileURL(output).href), temporary, dispose: () => rm(temporary, { recursive: true, force: true }) };
}

test("Praxa access requires a verified user and local runtime without granting Cursor entitlements", async () => {
  const loaded = await load("source/electron-main/account/cursor-auth-wiring.ts");
  const forbidden = () => { throw new Error("Unexpected Cursor service call"); };
  const status = { kind: "logged-in", authId: "supabase-user", email: "user@example.test" };
  let currentStatus = status;
  let boxRuntime = "remote";
  const service = {
    identityProvider: "supabase", subscribe: () => () => {}, getStatus: async () => currentStatus,
    getValidAccessToken: forbidden, login: async () => status, cancelLogin: async () => status,
    logout: async () => ({ kind: "logged-out" }), revokeForAccountRefusal: async () => ({ kind: "completed", status: { kind: "logged-out" } }),
    updateDisplayName: async () => status,
  };
  let wiring;
  try {
    wiring = loaded.module.createCursorAuthWiring({
      createAuthService: () => service, openExternal: forbidden, getAccountRuntime: () => null,
      emitAuthStatus: () => {}, sentryEnabled: true, syncSentryAccount: forbidden,
      fetchLocalToolPermissionCeiling: forbidden,
      settingsStore: { getLocalToolPermission: forbidden, setLocalToolPermissionCeiling: forbidden },
      syncHostSettingsToBox: forbidden,
    });
    await wiring.ensureCursorAuthService();
    wiring.deliverCursorAuthStatus(service, status);
    const edge = loaded.module.createCursorAccountEdgePort({
      ensureCursorAuthService: wiring.ensureCursorAuthService, currentAuthStatusFreshness: () => 1,
      getAccountRuntime: () => null, readSandAccess: forbidden, resetMcpManager: forbidden,
      getBoxRuntime: () => boxRuntime,
      refreshHostMcp: forbidden, resolveAvatar: forbidden, fetchWeeklyUsage: forbidden,
      isUsagePageEnabled: () => true, fetchUsageSummary: forbidden, fetchPrReviewPreferences: forbidden,
      fetchPrivacyModeEnabled: forbidden, cancelTrial: forbidden, invokeDashboardAction: forbidden,
    });
    assert.deepEqual(await edge.login(), status);
    assert.deepEqual(await edge.getSandAccess(), { state: "unavailable", reason: "notOffered" });
    assert.equal(await edge.getWeeklyUsage(), null);
    assert.equal(await edge.getUsageSummary(), null);
    assert.equal(await edge.getPrivacyModeEnabled(), true);
    assert.equal((await edge.cancelTrial()).ok, false);
    boxRuntime = "local-docker";
    assert.deepEqual(await edge.getSandAccessFresh(), { state: "granted", reason: "none" });
    currentStatus = { kind: "logged-out" };
    assert.equal((await edge.getSandAccess()).state, "unknown", "local runtime must not grant signed-out access");
    currentStatus = { kind: "logged-in" };
    assert.equal((await edge.getSandAccess()).state, "checking", "local access requires an identified user");
    currentStatus = status;
    boxRuntime = "remote";
    assert.deepEqual(await edge.getSandAccessFresh(), { state: "unavailable", reason: "notOffered" });
  } finally { wiring?.dispose(); await loaded.dispose(); }
});

test("Praxa env-file import selects only auth/model variables and preserves explicit overrides", async () => {
  const loaded = await load("source/shared/node/praxa-environment.ts");
  try {
    const file = path.join(loaded.temporary, ".env");
    await writeFile(file, "OPENAI_API_KEY=test-only-key\nEXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co\nEXPO_PUBLIC_SUPABASE_KEY=public-key\nSUPABASE_SERVICE_ROLE_KEY=must-not-load\nUNRELATED_SECRET=must-not-load\n");
    const env = loaded.module.readPraxaEnvironment({ PRAXA_ENV_FILE: file, OPENAI_API_KEY: "explicit-test-key" });
    assert.equal(env.OPENAI_API_KEY, "explicit-test-key");
    assert.equal(env.EXPO_PUBLIC_SUPABASE_URL, "https://example.supabase.co");
    assert.equal(env.EXPO_PUBLIC_SUPABASE_KEY, "public-key");
    assert.equal(env.SUPABASE_SERVICE_ROLE_KEY, undefined);
    assert.equal(env.UNRELATED_SECRET, undefined);
  } finally { await loaded.dispose(); }
});
