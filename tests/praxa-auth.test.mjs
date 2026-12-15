import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({ entryPoints: [fileURLToPath(new URL("../source/electron-main/account/praxa-auth.ts", import.meta.url))], bundle: true, platform: "node", format: "esm", target: "es2022", write: false });
const code = outputFiles[0].text;
const { SandPraxaAuthService, readPraxaAuthConfig, praxaSessionSecretKey, startPraxaAuthLoopback } = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
const leaseBuild = await build({ entryPoints: [fileURLToPath(new URL("../source/shared/node/automation-process-lease.ts", import.meta.url))], bundle: true, platform: "node", format: "esm", target: "es2022", write: false });
const { tryAcquireAutomationProcessLease } = await import(`data:text/javascript;base64,${Buffer.from(leaseBuild.outputFiles[0].text).toString("base64")}`);
const config = { supabaseUrl: "https://project.supabase.co", publishableKey: "sb_publishable_test", provider: "google", apiOrigin: "https://api.praxa.io" };
const now = 1_800_000_000_000;
const user = { id: "user-one", email: "user@example.com", user_metadata: { full_name: "User One" } };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const tokens = (suffix = "one") => ({ access_token: `access-${suffix}`, refresh_token: `refresh-${suffix}`, expires_in: 3600 });
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function secrets() {
  const values = new Map();
  return { values, readSecret: async (key) => values.get(key), writeSecret: async (key, value) => { values.set(key, value); }, deleteSecret: async (key) => { values.delete(key); }, isEncryptedStorageAvailable: () => true };
}
function harness(overrides = {}) {
  const store = overrides.secrets ?? secrets();
  const requests = [];
  const opened = [];
  let closed = 0;
  const service = new SandPraxaAuthService({
    config, secrets: store, now: () => now,
    openExternal: async (url) => { opened.push(url); },
    startLoopback: async () => ({ redirectUrl: "http://127.0.0.1:12345/auth/callback/random-state", code: Promise.resolve("auth-code"), close: () => { closed++; } }),
    fetch: async (url, init) => {
      requests.push({ url: String(url), init });
      if (String(url).includes("/token?")) return json(tokens());
      if (String(url).includes("/logout?")) return new Response(null, { status: 204 });
      return json(user);
    }, ...overrides,
  });
  return { service, store, requests, opened, get closed() { return closed; } };
}
function savedSession(changes = {}) {
  return { schemaVersion: 1, origin: config.supabaseUrl, accessToken: "access-old", refreshToken: "refresh-old", expiresAt: now + 3600_000, user, ...changes };
}

test("loopback callback accepts browser cookies from other localhost apps without relaxing callback routing", async () => {
  const callback = await startPraxaAuthLoopback({ signal: new AbortController().signal, timeoutMs: 5_000 });
  try {
    const headers = { cookie: `other_local_app=${"x".repeat(24 * 1024)}` };
    const wrongPath = new URL("/auth/callback/wrong-path?code=wrong-code", callback.redirectUrl);
    assert.equal((await fetch(wrongPath, { headers })).status, 404);
    const redirect = new URL(callback.redirectUrl);
    redirect.searchParams.set("code", "verified-code");
    const response = await fetch(redirect, { headers });
    assert.equal(response.status, 200);
    assert.equal(await callback.code, "verified-code");
    assert.equal(response.headers.get("cache-control"), "no-store");
  } finally { callback.close(); }
});

test("public config rejects service credentials and unsafe origins", () => {
  assert.equal(readPraxaAuthConfig({ SUPABASE_URL: config.supabaseUrl, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: config.publishableKey, PRAXA_AUTH_PROVIDER: "apple" }).provider, "apple");
  assert.throws(() => readPraxaAuthConfig({ EXPO_PUBLIC_SUPABASE_URL: config.supabaseUrl, EXPO_PUBLIC_SUPABASE_KEY: "sb_secret_private" }), /public.*key/);
  const serviceKey = `x.${Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url")}.x`;
  assert.throws(() => readPraxaAuthConfig({ EXPO_PUBLIC_SUPABASE_URL: config.supabaseUrl, EXPO_PUBLIC_SUPABASE_KEY: serviceKey }), /service-role/);
  assert.throws(() => readPraxaAuthConfig({ EXPO_PUBLIC_SUPABASE_URL: "http://remote.example", EXPO_PUBLIC_SUPABASE_KEY: config.publishableKey }), /HTTPS/);
});

test("PKCE login validates identity, preserves project-scoped storage and denies legacy token consumers", async () => {
  const h = harness();
  const status = await h.service.login();
  assert.equal(status.authId, user.id);
  assert.equal(status.displayName, "User One");
  assert.equal(h.service.identityProvider, "supabase");
  const authorize = new URL(h.opened[0]);
  assert.equal(authorize.searchParams.get("provider"), "google");
  assert.equal(authorize.searchParams.get("code_challenge_method"), "s256");
  const exchange = JSON.parse(h.requests[0].init.body);
  assert.equal(exchange.auth_code, "auth-code");
  assert.equal(authorize.searchParams.get("code_challenge"), createHash("sha256").update(exchange.code_verifier).digest("base64url"));
  assert.equal(h.requests[1].init.headers.Authorization, "Bearer access-one");
  assert.equal(h.requests[0].init.redirect, "error");
  assert.equal(h.closed, 1);
  assert.deepEqual([...h.store.values.keys()], [praxaSessionSecretKey(config.supabaseUrl)]);
  await assert.rejects(h.service.getValidAccessToken(), /explicit authorized/);
  await assert.rejects(h.service.getValidAccessToken({ backendUrl: "https://api2.cursor.sh" }), /cannot be used/);
  await assert.rejects(h.service.getValidAccessToken({ backendUrl: "https://api.praxa.io.attacker.example" }), /cannot be used/);
  assert.equal(await h.service.getValidAccessToken({ backendUrl: "https://api.praxa.io/v1/chat" }), "access-one");
  assert.equal(await h.service.peekAccessToken(), null);

  const restored = harness({ secrets: h.store });
  assert.equal((await restored.service.getStatus()).authId, user.id);
  assert.equal(restored.requests.length, 1, "restoring a saved session checks /user");
  assert.match(restored.requests[0].url, /\/user$/);
  await restored.service.logout();
  assert.equal(h.store.values.size, 0);
  assert.match(restored.requests[1].url, /logout\?scope=local$/);
});

test("unverified login and foreign-project sessions never produce a signed-in user", async () => {
  const h = harness({ fetch: async (url) => String(url).includes("/token?") ? json(tokens()) : json({ message: "denied" }, 401) });
  await assert.rejects(h.service.login(), /401/);
  assert.equal((await h.service.getStatus()).kind, "logged-out");
  assert.equal(h.store.values.size, 0);

  const store = secrets();
  store.values.set(praxaSessionSecretKey(config.supabaseUrl), JSON.stringify(savedSession({ origin: "https://other.supabase.co" })));
  const restored = harness({ secrets: store });
  assert.equal((await restored.service.getStatus()).kind, "logged-out");
  assert.equal(restored.requests.length, 0, "a foreign project's bearer must never be sent");
  assert.equal(store.values.size, 0);
});

test("cancelling during token exchange prevents credentials from returning", async () => {
  const exchangeStarted = deferred();
  const exchangeResult = deferred();
  const h = harness({ fetch: async (url) => {
    if (String(url).includes("/token?")) { exchangeStarted.resolve(); return exchangeResult.promise; }
    return json(user);
  } });
  const login = h.service.login();
  await exchangeStarted.promise;
  await h.service.cancelLogin();
  exchangeResult.resolve(json(tokens()));
  assert.equal((await login).kind, "logged-out");
  assert.equal((await h.service.getStatus()).kind, "logged-out");
  assert.equal(h.store.values.size, 0);
});

test("logout during a pending secure-store write removes the late result", async () => {
  const store = secrets();
  const writing = deferred();
  const release = deferred();
  const baseWrite = store.writeSecret;
  store.writeSecret = async (key, value) => { writing.resolve(); await release.promise; await baseWrite(key, value); };
  const h = harness({ secrets: store });
  const login = h.service.login();
  await writing.promise;
  const logout = h.service.logout();
  release.resolve();
  await Promise.all([login, logout]);
  assert.equal(store.values.size, 0);
  assert.equal((await h.service.getStatus()).kind, "logged-out");
});

test("concurrent expiry checks rotate once and preserve the authenticated account", async () => {
  const store = secrets();
  store.values.set(praxaSessionSecretKey(config.supabaseUrl), JSON.stringify(savedSession({ expiresAt: now - 1 })));
  const h = harness({ secrets: store });
  const results = await Promise.all([
    h.service.getValidAccessToken({ backendUrl: config.supabaseUrl }),
    h.service.getValidAccessToken({ backendUrl: config.apiOrigin }),
    h.service.getStatus(),
  ]);
  assert.deepEqual(results.slice(0, 2), ["access-one", "access-one"]);
  assert.equal(h.requests.filter(({ url }) => url.includes("grant_type=refresh_token")).length, 1);
  assert.equal(JSON.parse(h.requests[0].init.body).refresh_token, "refresh-old");
  assert.equal(JSON.parse(store.values.get(praxaSessionSecretKey(config.supabaseUrl))).refreshToken, "refresh-one");

  const deniedStore = secrets();
  deniedStore.values.set(praxaSessionSecretKey(config.supabaseUrl), JSON.stringify(savedSession({ expiresAt: now - 1 })));
  const denied = harness({ secrets: deniedStore, fetch: async () => json({ error: "invalid_grant" }, 400) });
  await assert.rejects(denied.service.getValidAccessToken({ backendUrl: config.supabaseUrl }), /400/);
  assert.equal(deniedStore.values.size, 0);
  assert.equal((await denied.service.getStatus()).kind, "logged-out");
});

test("account refusal reports failed deletion while denying retained credentials", async () => {
  const h = harness();
  await h.service.login();
  h.store.deleteSecret = async () => { throw new Error("keychain unavailable"); };
  const result = await h.service.revokeForAccountRefusal();
  assert.equal(result.kind, "failed");
  assert.match(result.status.errorMessage, /could not be removed/);
  await assert.rejects(h.service.getValidAccessToken({ backendUrl: config.supabaseUrl }), /Sign in/);
});

test("GUI and worker serialize a shared persisted refresh and observe each other's logout", async () => {
  const directory = await mkdtemp(join(tmpdir(), "praxa-auth-shared-"));
  const sessionLockPath = join(directory, "sand-secrets.json");
  const store = secrets();
  const key = praxaSessionSecretKey(config.supabaseUrl);
  store.values.set(key, JSON.stringify(savedSession({ expiresAt: now - 1 })));
  const started = deferred();
  const release = deferred();
  let refreshes = 0;
  const request = async (url) => {
    if (String(url).includes("grant_type=refresh_token")) { refreshes++; started.resolve(); await release.promise; return json(tokens("shared")); }
    return String(url).includes("/logout?") ? new Response(null, { status: 204 }) : json(user);
  };
  const gui = harness({ secrets: store, sessionLockPath, fetch: request });
  const worker = harness({ secrets: store, sessionLockPath, fetch: request });
  try {
    const first = gui.service.getValidAccessToken({ backendUrl: config.apiOrigin });
    await started.promise;
    const second = worker.service.getValidAccessToken({ backendUrl: config.apiOrigin });
    release.resolve();
    assert.deepEqual(await Promise.all([first, second]), ["access-shared", "access-shared"]);
    assert.equal(refreshes, 1, "two processes must not redeem the same refresh token");
    await gui.service.logout();
    await assert.rejects(worker.service.getValidAccessToken({ backendUrl: config.apiOrigin }), /Sign in/);
    assert.equal(store.values.has(key), false);
  } finally { gui.service.dispose(); worker.service.dispose(); await rm(directory, { recursive: true, force: true }); }
});

test("a revoked or replaced saved session cannot be restored by a late refresh result", async () => {
  for (const replacement of [null, JSON.stringify(savedSession({ accessToken: "new-login", refreshToken: "new-refresh" }))]) {
    const store = secrets();
    const key = praxaSessionSecretKey(config.supabaseUrl);
    store.values.set(key, JSON.stringify(savedSession({ expiresAt: now - 1 })));
    const started = deferred();
    const release = deferred();
    const h = harness({ secrets: store, fetch: async (url) => {
      if (String(url).includes("grant_type=refresh_token")) { started.resolve(); await release.promise; return json(tokens("late")); }
      return json(user);
    } });
    const refreshing = h.service.getValidAccessToken({ backendUrl: config.apiOrigin });
    await started.promise;
    if (replacement == null) store.values.delete(key); else store.values.set(key, replacement);
    release.resolve();
    await assert.rejects(refreshing, /superseded/);
    assert.equal(store.values.get(key) ?? null, replacement);
    h.service.dispose();
  }
});

test("a stale refresh refusal cannot remove a new saved login", async () => {
  const store = secrets();
  const key = praxaSessionSecretKey(config.supabaseUrl);
  store.values.set(key, JSON.stringify(savedSession({ expiresAt: now - 1 })));
  const started = deferred();
  const release = deferred();
  const h = harness({ secrets: store, fetch: async (url) => {
    if (String(url).includes("grant_type=refresh_token")) { started.resolve(); await release.promise; return json({ error: "invalid_grant" }, 400); }
    return json(user);
  } });
  const refreshing = h.service.getValidAccessToken({ backendUrl: config.apiOrigin });
  await started.promise;
  const replacement = JSON.stringify(savedSession({ accessToken: "new-login", refreshToken: "new-refresh" }));
  store.values.set(key, replacement);
  release.resolve();
  await assert.rejects(refreshing, /superseded/);
  assert.equal(store.values.get(key), replacement);
  assert.equal(await h.service.getValidAccessToken({ backendUrl: config.apiOrigin }), "new-login");
  h.service.dispose();
});

test("logout ends signed out even when the saved session cannot be removed", async () => {
  const store = secrets();
  const key = praxaSessionSecretKey(config.supabaseUrl);
  store.values.set(key, JSON.stringify(savedSession()));
  store.deleteSecret = async () => { throw new Error("secure storage unavailable"); };
  const h = harness({ secrets: store });
  const seen = [];
  h.service.subscribe(status => seen.push(status.kind));
  assert.equal((await h.service.getStatus()).kind, "logged-in");
  const status = await h.service.logout();
  assert.equal(status.kind, "logged-out", "a user-initiated sign-out resolves instead of throwing");
  assert.match(status.errorMessage ?? "", /could not be removed/);
  assert.equal(seen.at(-1), "logged-out");
  assert.equal((await h.service.getStatus()).kind, "logged-out", "the in-memory session is gone even though the disk copy remains");
  await assert.rejects(h.service.getValidAccessToken({ backendUrl: config.apiOrigin }), /Sign in/);
  assert.ok(h.requests.some(request => request.url.includes("/logout?")), "the remote session is still revoked");
});

test("logout stays responsive while another process holds the session lock", async () => {
  const directory = await mkdtemp(join(tmpdir(), "praxa-auth-lock-"));
  const sessionLockPath = join(directory, "sand-secrets.json");
  const store = secrets();
  const key = praxaSessionSecretKey(config.supabaseUrl);
  store.values.set(key, JSON.stringify(savedSession()));
  const h = harness({ secrets: store, sessionLockPath, clearLockTimeoutMs: 200 });
  assert.equal((await h.service.getStatus()).kind, "logged-in");
  // withAutomationFileLock leases "<path>.mutation-lock"; hold exactly that identity, as a stuck sibling process would.
  const lease = await tryAcquireAutomationProcessLease(`${sessionLockPath}.${key}.auth-session.mutation-lock`);
  assert.ok(lease, "the test holds the lock the way a stuck sibling process would");
  try {
    const started = Date.now();
    const status = await h.service.logout();
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 150, `sign-out waited on the held lock before giving up (${elapsed}ms)`);
    assert.ok(elapsed < 5_000, "sign-out must not block for the lock's full minute");
    assert.equal(status.kind, "logged-out");
    assert.equal((await h.service.getStatus()).kind, "logged-out");
  } finally { await lease.release(); h.service.dispose(); await rm(directory, { recursive: true, force: true }); }
});

test("login still opens the browser and completes when another process keeps the session lock", async () => {
  const directory = await mkdtemp(join(tmpdir(), "praxa-auth-login-lock-"));
  const sessionLockPath = join(directory, "sand-secrets.json");
  const key = praxaSessionSecretKey(config.supabaseUrl);
  const h = harness({ sessionLockPath, lockWaitTimeoutMs: 200 });
  const lease = await tryAcquireAutomationProcessLease(`${sessionLockPath}.${key}.auth-session.mutation-lock`);
  assert.ok(lease, "a wedged sibling process holds the session lock for the whole test");
  try {
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("login blocked on the held lock")), 5_000).unref());
    const status = await Promise.race([h.service.login(), timeout]);
    assert.equal(status.kind, "logged-in", "the user's sign-in wins over a wedged background lock");
    assert.equal(h.opened.length, 1, "the browser flow was opened");
    assert.equal(h.store.values.has(key), true, "the new session was saved");
  } finally { await lease.release(); h.service.dispose(); await rm(directory, { recursive: true, force: true }); }
});
