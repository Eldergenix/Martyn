import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const { outputFiles } = await build({ stdin: { contents: 'export * from "./source/electron-main/account/praxa-auth.ts"; export * from "./source/electron-main/account/praxa-presence-service.ts";', resolveDir: root }, bundle: true, platform: "node", format: "esm", target: "es2022", write: false });
const { SandPraxaAuthService, praxaSessionSecretKey, createProductionPraxaPresence } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
const userId = "11111111-1111-4111-8111-111111111111", sessionId = "22222222-2222-4222-8222-222222222222";
const totpId = "33333333-3333-4333-8333-333333333333", phoneId = "44444444-4444-4444-8444-444444444444", challengeId = "55555555-5555-4555-8555-555555555555";
const config = { supabaseUrl: "https://project.supabase.co", publishableKey: "sb_publishable_test", provider: "google", apiOrigin: "https://agent.praxa.io" };
const accessToken = (id = sessionId, suffix = "old") => `eyJhbGciOiJFUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: userId, session_id: id, suffix })).toString("base64url")}.signature`;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function deferred() { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; }
function harness(options = {}) {
  const now = Date.now();
  const key = praxaSessionSecretKey(config.supabaseUrl);
  const stored = { schemaVersion: 1, origin: config.supabaseUrl, accessToken: accessToken(), refreshToken: "refresh-old", expiresAt: now + 3_600_000, user: { id: userId } };
  const values = options.values ?? new Map([[key, JSON.stringify(stored)]]), calls = [];
  const secrets = { readSecret: async name => values.get(name), writeSecret: async (name, value) => { values.set(name, value); }, deleteSecret: async name => { values.delete(name); }, isEncryptedStorageAvailable: () => true };
  const user = { id: userId, factors: [
    { id: totpId, factor_type: "totp", status: "verified", friendly_name: "Authenticator" },
    { id: phoneId, factor_type: "phone", status: "verified", friendly_name: "Phone", phone: "+15551234567" },
    { id: "66666666-6666-4666-8666-666666666666", factor_type: "totp", status: "unverified", secret: "must-not-return" },
    { id: "77777777-7777-4777-8777-777777777777", factor_type: "webauthn", status: "verified" },
  ] };
  const service = new SandPraxaAuthService({ config, secrets, openExternal: () => {}, now: () => now,
    fetch: async (url, init) => {
      const request = { path: new URL(String(url)).pathname, init }; calls.push(request);
      const overridden = await options.request?.(request);
      if (overridden) return overridden;
      if (request.path.endsWith("/challenge")) return json({ id: challengeId, type: request.path.includes(phoneId) ? "phone" : "totp", expires_at: Math.floor(now / 1000) + 300 });
      if (request.path.endsWith("/verify")) return json({ access_token: accessToken(sessionId, "verified"), refresh_token: "refresh-verified", expires_in: 3600 });
      return json(options.user ?? user);
    },
  });
  let epoch = 1, productId = "praxa-ios", scope = userId;
  const context = {
    env: {}, settings: { settingsStore: { getBoxRuntime: () => "e2b", getPraxaAgentConfiguration: () => ({ apiUrl: config.apiOrigin, productId }) } },
    accountLifecycle: { getAccountScope: () => scope, getGeneration: () => epoch, isSignedIn: () => Boolean(scope), isAccountDeparting: () => false },
    requireAccount: () => ({ getAuthService: async () => service }),
  };
  const bridge = createProductionPraxaPresence({ getContext: () => context });
  return { bridge, service, values, key, calls, now, stored, secrets,
    changeAccount() { epoch++; scope = userId; }, replaceAccount() { scope = "99999999-9999-4999-8999-999999999999"; },
    changeProduct() { productId = "other-workspace"; } };
}

const setupSecret = "JBSWY3DPEHPK3PXP", setupCode = "739021";
const setupUri = `otpauth://totp/Praxa:test%40example.com?secret=${setupSecret}&issuer=Praxa&algorithm=SHA1&digits=6&period=30`;
const isEnrollmentRequest = request => request.path === "/auth/v1/factors" && request.init.method === "POST";
function createTotpResponse(request, user) {
  const body = JSON.parse(request.init.body);
  assert.deepEqual(Object.keys(body).sort(), ["factor_type", "friendly_name", "issuer"]);
  assert.equal(body.factor_type, "totp"); assert.equal(body.issuer, "Praxa");
  assert.equal(typeof body.friendly_name, "string");
  user.factors.push({ id: totpId, factor_type: "totp", status: "unverified", friendly_name: body.friendly_name });
  return json({ id: totpId, type: "totp", friendly_name: body.friendly_name, totp: { secret: setupSecret, uri: setupUri } });
}
function assertNoEnrollmentSecrets(value) {
  assert.doesNotMatch(JSON.stringify(value), /JBSWY3DPEHPK3PXP|otpauth:|refresh-verified|signature/);
  const visit = current => {
    if (!current || typeof current !== "object") { assert.notEqual(current, setupCode); return; }
    for (const [key, item] of Object.entries(current)) {
      assert.ok(!["secret", "uri", "qr_code", "code", "access_token", "refresh_token", "accessToken", "refreshToken", "enrollmentDisplay"].includes(key), `unexpected secret field: ${key}`);
      visit(item);
    }
  };
  visit(value);
}
function assertSecretFreeEnrollmentJournal(h) {
  const entries = [...h.values.entries()].filter(([key]) => key !== h.key);
  for (const [, raw] of entries) assertNoEnrollmentSecrets(JSON.parse(raw));
  return entries;
}

test("presence returns only verified factor metadata and persists server-issued verified session", async () => {
  const h = harness();
  try {
    const status = await h.bridge.dispatch("status", {});
    assert.deepEqual(status.factors.map(value => value.type), ["totp", "phone"]);
    assert.equal(status.verified, false);
    assert.doesNotMatch(JSON.stringify(status), /access_token|refreshToken|must-not-return|15551234567|session_id/);
    assert.equal(h.calls.filter(value => value.path.endsWith("/challenge")).length, 0, "listing factors must not send an SMS");
    const pending = await h.bridge.dispatch("challenge", { factorId: totpId });
    assert.equal(pending.challenge.id, challengeId);
    assert.deepEqual(JSON.parse(h.calls.find(value => value.path.endsWith("/challenge")).init.body), {});
    const verified = await h.bridge.dispatch("verify", { challengeId, code: "123456" });
    assert.equal(verified.verified, true);
    assert.equal(verified.challenge, undefined);
    const saved = JSON.parse(h.values.get(h.key));
    assert.equal(saved.accessToken, accessToken(sessionId, "verified"));
    assert.equal(saved.refreshToken, "refresh-verified");
    assert.equal(await h.service.getValidAccessToken({ backendUrl: config.apiOrigin }), saved.accessToken);
    assert.doesNotMatch(JSON.stringify(verified), /123456|refresh-verified|signature/);
  } finally { h.bridge.dispose(); h.service.dispose(); }
});

test("only explicit selection of an enrolled phone factor sends an SMS", async () => {
  const h = harness();
  try {
    await h.bridge.dispatch("status", {});
    await assert.rejects(h.bridge.dispatch("challenge", { factorId: "../../token" }), /enrolled/);
    await assert.rejects(h.bridge.dispatch("challenge", { factorId: "66666666-6666-4666-8666-666666666666" }), /unavailable/);
    assert.equal(h.calls.filter(value => value.path.endsWith("/challenge")).length, 0);
    const pending = await h.bridge.dispatch("challenge", { factorId: phoneId });
    assert.equal(pending.challenge.type, "phone");
    assert.deepEqual(JSON.parse(h.calls.find(value => value.path.endsWith("/challenge")).init.body), { channel: "sms" });
    await assert.rejects(h.bridge.dispatch("verify", { challengeId, code: "code123456" }), /six-digit/);
    assert.equal(h.calls.filter(value => value.path.endsWith("/verify")).length, 0);
  } finally { h.bridge.dispose(); h.service.dispose(); }
});

test("changed workspace, account epoch and replaced same-user session reject late MFA writes", async () => {
  for (const change of ["product", "epoch", "session", "reset"]) {
    const started = deferred(), result = deferred();
    const h = harness({ request: async request => {
      if (request.path.endsWith("/verify")) { started.resolve(); return result.promise; }
    } });
    try {
      await h.bridge.dispatch("status", {});
      await h.bridge.dispatch("challenge", { factorId: totpId });
      const old = h.values.get(h.key);
      const verifying = h.bridge.dispatch("verify", { challengeId, code: "123456" });
      await started.promise;
      if (change === "product") h.changeProduct();
      if (change === "epoch") h.changeAccount();
      if (change === "reset") h.bridge.reset();
      const replacement = JSON.stringify({ ...h.stored, accessToken: accessToken("88888888-8888-4888-8888-888888888888", "replacement"), refreshToken: "new-login-refresh" });
      if (change === "session") h.values.set(h.key, replacement);
      result.resolve(json({ access_token: accessToken(sessionId, "late"), refresh_token: "refresh-late", expires_in: 3600 }));
      await assert.rejects(verifying, /changed|superseded/);
      assert.equal(h.values.get(h.key), change === "session" ? replacement : old);
    } finally { h.bridge.dispose(); h.service.dispose(); }
  }
});

test("foreign verified session, excessive challenge lifetime and unavailable secure storage are rejected", async () => {
  for (const failure of ["session", "expiry", "storage"]) {
    const h = harness({ request: async request => {
      if (failure === "expiry" && request.path.endsWith("/challenge")) return json({ id: challengeId, type: "totp", expires_at: Math.floor(Date.now() / 1000) + 3600 });
      if (failure === "session" && request.path.endsWith("/verify")) return json({ access_token: accessToken("88888888-8888-4888-8888-888888888888"), refresh_token: "foreign-refresh", expires_in: 3600 });
    } });
    try {
      const before = h.values.get(h.key);
      if (failure === "expiry") await assert.rejects(h.bridge.dispatch("challenge", { factorId: totpId }), /could not be started/);
      else {
        await h.bridge.dispatch("challenge", { factorId: totpId });
        if (failure === "storage") h.secrets.isEncryptedStorageAvailable = () => false;
        await assert.rejects(h.bridge.dispatch("verify", { challengeId, code: "123456" }), /session changed|Secure credential storage/);
      }
      assert.equal(h.values.get(h.key), before);
    } finally { h.bridge.dispose(); h.service.dispose(); }
  }
});

test("a lost verification response cannot replay the original challenge or claim verification", async () => {
  const h = harness({ request: async request => { if (request.path.endsWith("/verify")) throw new Error("Connection ended."); } });
  try {
    await h.bridge.dispatch("challenge", { factorId: totpId });
    await assert.rejects(h.bridge.dispatch("verify", { challengeId, code: "123456" }), /Connection ended/);
    await assert.rejects(h.bridge.dispatch("verify", { challengeId, code: "123456" }), /new.*challenge/);
    assert.equal(h.calls.filter(value => value.path.endsWith("/verify")).length, 1);
    const state = await h.bridge.dispatch("status", {});
    assert.equal(state.verified, false); assert.equal(state.challenge, undefined);
  } finally { h.bridge.dispose(); h.service.dispose(); }
});

test("explicit TOTP setup exposes its seed once and saves only authenticated original-session verification tokens", async () => {
  for (const outcome of ["valid", "foreign-session", "foreign-user", "incomplete"]) {
    const user = { id: userId, factors: [] };
    const verifiedToken = accessToken(sessionId, "verified");
    const h = harness({ user, request: async request => {
      if (isEnrollmentRequest(request)) return createTotpResponse(request, user);
      if (request.path.endsWith("/verify")) {
        assert.deepEqual(JSON.parse(request.init.body), { challenge_id: challengeId, code: setupCode });
        if (outcome === "foreign-session") return json({ access_token: accessToken("88888888-8888-4888-8888-888888888888", "foreign"), refresh_token: "foreign-refresh", expires_in: 3600 });
        if (outcome === "incomplete") return json({ access_token: verifiedToken, expires_in: 3600 });
        if (outcome === "valid") user.factors[0].status = "verified";
        return json({ access_token: verifiedToken, refresh_token: "refresh-verified", expires_in: 3600 });
      }
      if (outcome === "foreign-user" && request.path.endsWith("/user") && request.init.headers.Authorization === `Bearer ${verifiedToken}`) {
        return json({ id: "99999999-9999-4999-8999-999999999999", factors: [] });
      }
    } });
    try {
      const before = h.values.get(h.key);
      const initial = await h.bridge.dispatch("status", {});
      assert.deepEqual(initial, { factors: [], verified: false });
      assert.equal(h.calls.filter(isEnrollmentRequest).length, 0);
      assert.equal(h.calls.filter(value => value.path.endsWith("/challenge")).length, 0);
      const { enrollmentDisplay, ...setup } = await h.bridge.dispatch("enrollTotp", {});
      assert.equal(enrollmentDisplay.enrollmentId, setup.totpEnrollment.id);
      assert.equal(enrollmentDisplay.secret, setupSecret); assert.equal(enrollmentDisplay.uri, setupUri);
      assert.equal(setup.totpEnrollment.canVerify, true);
      assertNoEnrollmentSecrets(setup);
      assert.equal(assertSecretFreeEnrollmentJournal(h).length, 1);
      assert.equal(h.values.get(h.key), before, "enrollment must not replace the original login");
      const status = await h.bridge.dispatch("status", {});
      assertNoEnrollmentSecrets(status);
      assert.equal(status.enrollmentDisplay, undefined);
      assert.equal(h.calls.filter(value => value.path.endsWith("/challenge")).length, 0, "setup must wait for the human's code submission");
      const args = { enrollmentId: setup.totpEnrollment.id, code: setupCode };
      if (outcome === "valid") {
        const verified = await h.bridge.dispatch("verifyTotpEnrollment", args);
        assert.equal(verified.verified, true); assert.equal(verified.totpEnrollment, undefined);
        assert.deepEqual(verified.factors.map(value => value.id), [totpId]);
        const saved = JSON.parse(h.values.get(h.key));
        assert.equal(saved.accessToken, verifiedToken); assert.equal(saved.refreshToken, "refresh-verified");
        assert.equal(await h.service.getValidAccessToken({ backendUrl: config.apiOrigin }), verifiedToken);
        assertNoEnrollmentSecrets(verified);
        assert.equal(assertSecretFreeEnrollmentJournal(h).length, 0);
      } else {
        await assert.rejects(h.bridge.dispatch("verifyTotpEnrollment", args), /session changed|different account|incomplete credentials/);
        assert.equal(h.values.get(h.key), before, `${outcome} must not replace the native login`);
        const failed = await h.bridge.dispatch("status", {});
        assert.equal(failed.verified, false); assert.equal(failed.totpEnrollment.canVerify, false);
        assertNoEnrollmentSecrets(failed); assert.equal(assertSecretFreeEnrollmentJournal(h).length, 1);
        await assert.rejects(h.bridge.dispatch("verifyTotpEnrollment", args), /original authenticator setup/);
      }
      assert.deepEqual(JSON.parse(h.calls.find(value => value.path.endsWith("/challenge")).init.body), {});
      assert.equal(h.calls.filter(value => value.path.endsWith("/verify")).length, 1);
      assertNoEnrollmentSecrets(await h.bridge.dispatch("status", {}));
    } finally { h.bridge.dispose(); h.service.dispose(); }
  }
});

test("lost TOTP creation replies retain a secret-free duplicate fence across native auth restart", async () => {
  for (const applied of [false, true]) {
    const user = { id: userId, factors: [] };
    let creates = 0;
    const request = async request => {
      if (!isEnrollmentRequest(request)) return;
      creates++;
      if (applied) createTotpResponse(request, user);
      throw new Error("Connection ended before the enrollment reply.");
    };
    const first = harness({ user, request });
    try {
      await assert.rejects(first.bridge.dispatch("enrollTotp", {}), /Connection ended/);
      assert.equal(assertSecretFreeEnrollmentJournal(first).length, 1);
    } finally { first.bridge.dispose(); first.service.dispose(); }
    const restarted = harness({ user, request, values: first.values });
    try {
      const restored = await restarted.bridge.dispatch("status", {});
      assert.equal(restored.verified, false); assert.equal(restored.enrollmentDisplay, undefined);
      assert.equal(restored.totpEnrollment.state, applied ? "awaiting_code" : "outcome_unknown");
      assert.equal(restored.totpEnrollment.canVerify, applied); assert.equal(restored.totpEnrollment.canCancel, applied);
      assertNoEnrollmentSecrets(restored); assert.equal(assertSecretFreeEnrollmentJournal(restarted).length, 1);
      await assert.rejects(restarted.bridge.dispatch("enrollTotp", {}), /original authenticator setup/);
      assert.equal(creates, 1, "a missing factor or recovered factor must never replay creation");
      assert.equal(restarted.calls.filter(value => value.path.endsWith("/challenge") || value.init.method === "DELETE").length, 0);
    } finally { restarted.bridge.dispose(); restarted.service.dispose(); }
  }
});

test("late TOTP enrollment, verification and cancellation responses cannot cross account, product, epoch or session fences", async () => {
  for (const stage of ["enroll", "verify", "cancel"]) for (const change of ["product", "epoch", "account", "auth-epoch", "session"]) {
    const user = { id: userId, factors: [] }, started = deferred(), response = deferred();
    const isTarget = request => stage === "enroll" ? isEnrollmentRequest(request)
      : stage === "verify" ? request.path.endsWith("/verify") : request.init.method === "DELETE";
    let enrollmentResponse;
    const h = harness({ user, request: async request => {
      if (isEnrollmentRequest(request)) {
        enrollmentResponse = createTotpResponse(request, user);
        if (stage !== "enroll") return enrollmentResponse;
      }
      if (isTarget(request)) { started.resolve(); return response.promise; }
    } });
    try {
      const setup = stage === "enroll" ? undefined : await h.bridge.dispatch("enrollTotp", {});
      const action = stage === "enroll" ? "enrollTotp" : stage === "verify" ? "verifyTotpEnrollment" : "cancelTotpEnrollment";
      const args = stage === "enroll" ? {} : { enrollmentId: setup.totpEnrollment.id, ...(stage === "verify" ? { code: setupCode } : {}) };
      const before = h.values.get(h.key);
      const pending = h.bridge.dispatch(action, args);
      await started.promise;
      if (change === "product") h.changeProduct();
      if (change === "epoch") h.changeAccount();
      if (change === "account") h.replaceAccount();
      if (change === "auth-epoch") h.service.dispose();
      const replacement = JSON.stringify({ ...h.stored, accessToken: accessToken("88888888-8888-4888-8888-888888888888", "replacement"), refreshToken: "new-login-refresh" });
      if (change === "session") h.values.set(h.key, replacement);
      if (stage === "verify") {
        user.factors[0].status = "verified";
        response.resolve(json({ access_token: accessToken(sessionId, "late"), refresh_token: "refresh-late", expires_in: 3600 }));
      } else if (stage === "cancel") {
        user.factors = []; response.resolve(json({ id: totpId }));
      } else response.resolve(enrollmentResponse);
      await assert.rejects(pending, /changed|superseded/, `${stage}/${change}`);
      assert.equal(h.values.get(h.key), change === "session" ? replacement : before, `${stage}/${change} must preserve the current native login`);
      assertSecretFreeEnrollmentJournal(h);
      await assert.rejects(h.bridge.dispatch(action, args), /changed|superseded/);
      assert.equal(h.calls.filter(isTarget).length, 1, `${stage}/${change} must not replay a stale mutation`);
    } finally { h.bridge.dispose(); h.service.dispose(); }
  }
});

test("explicit TOTP cancellation deletes only the exact observed unverified setup and preserves verified factors", async () => {
  for (const becameVerified of [false, true]) {
    const user = { id: userId, factors: [] };
    const h = harness({ user, request: async request => {
      if (isEnrollmentRequest(request)) return createTotpResponse(request, user);
      if (request.init.method === "DELETE") {
        assert.equal(request.path, `/auth/v1/factors/${totpId}`);
        user.factors = user.factors.filter(value => value.id !== totpId);
        return json({ id: totpId });
      }
    } });
    try {
      const before = h.values.get(h.key);
      const setup = await h.bridge.dispatch("enrollTotp", {});
      user.factors.push({ id: phoneId, factor_type: "phone", status: "verified", friendly_name: "Existing phone" });
      if (becameVerified) user.factors[0].status = "verified";
      const args = { enrollmentId: setup.totpEnrollment.id };
      if (becameVerified) await assert.rejects(h.bridge.dispatch("cancelTotpEnrollment", args), /exact unfinished authenticator setup/);
      else {
        const cancelled = await h.bridge.dispatch("cancelTotpEnrollment", args);
        assert.equal(cancelled.totpEnrollment, undefined); assert.equal(cancelled.verified, false);
        assertNoEnrollmentSecrets(cancelled);
      }
      assert.equal(h.calls.filter(value => value.init.method === "DELETE").length, becameVerified ? 0 : 1);
      assert.equal(user.factors.some(value => value.id === phoneId && value.status === "verified"), true);
      assert.equal(user.factors.some(value => value.id === totpId && value.status === "verified"), becameVerified);
      assert.equal(h.values.get(h.key), before);
      const status = await h.bridge.dispatch("status", {});
      assert.equal(status.totpEnrollment, undefined); assert.equal(status.verified, false, "a verified factor alone is not recent presence");
      assertNoEnrollmentSecrets(status); assert.equal(assertSecretFreeEnrollmentJournal(h).length, 0);
    } finally { h.bridge.dispose(); h.service.dispose(); }
  }
});
