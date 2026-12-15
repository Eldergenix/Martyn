import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
async function load(relative) {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-host-auth-"));
  const output = path.join(temporary, "module.mjs");
  await build({ entryPoints: [path.join(root, relative)], outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", logLevel: "silent", banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' } });
  return { module: await import(pathToFileURL(output).href), temporary, dispose: () => rm(temporary, { recursive: true, force: true }) };
}

const origin = "https://api.praxa.test";
const credential = (overrides = {}) => ({ origin, accessToken: "test-user-token", expiresAtMs: Date.now() + 300_000, ...overrides });

test("host Praxa connector configuration requires an explicit HTTPS origin", async () => {
  const loaded = await load("source/host/extensions/auth/praxa-connector-auth.ts");
  try {
    const { readPraxaConnectorAuthConfig: config } = loaded.module;
    assert.equal(config({}), null);
    assert.throws(() => config({ PRAXA_CONNECTOR_TOKEN_FILE: "/run/praxa.json" }), /requires PRAXA_API_ORIGIN/);
    for (const value of ["http://127.0.0.1:8791", "http://api.praxa.test", `${origin}/path`, `https://user:pass@api.praxa.test`, `${origin}?key=value`]) {
      assert.throws(() => config({ PRAXA_API_ORIGIN: value }), /HTTPS origin/);
    }
    assert.throws(() => config({ PRAXA_API_ORIGIN: origin, PRAXA_CONNECTOR_TOKEN_FILE: "relative.json" }), /absolute path/);
  } finally { await loaded.dispose(); }
});

test("host Praxa user credentials are origin bound, fresh, private, and rotatable", async () => {
  const loaded = await load("source/host/extensions/auth/praxa-connector-auth.ts");
  try {
    const tokenFile = path.join(loaded.temporary, "credential.json");
    const config = loaded.module.readPraxaConnectorAuthConfig({ PRAXA_API_ORIGIN: origin, PRAXA_CONNECTOR_TOKEN_FILE: tokenFile });
    const read = (backendUrl = `${origin}/api/connectors`) => loaded.module.readPraxaConnectorAccessToken(config, { backendUrl });
    const save = (value) => writeFile(tokenFile, JSON.stringify(value), { mode: 0o600 });
    await save(credential());
    assert.equal(await read(), "test-user-token");
    await save(credential({ accessToken: "rotated-user-token" }));
    assert.equal(await read(), "rotated-user-token");
    for (const backendUrl of [undefined, "https://api2.cursor.sh", `${origin}.attacker.test`, "https://user:pass@api.praxa.test"]) {
      await assert.rejects(loaded.module.readPraxaConnectorAccessToken(config, { backendUrl }), /explicit request/);
    }
    for (const value of [credential({ origin: "https://other.praxa.test" }), credential({ expiresAtMs: Date.now() }), credential({ accessToken: "sb_secret_project" }), credential({ accessToken: "sk-provider-key" }), credential({ accessToken: `x.${Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url")}.x` }), credential({ accessToken: `x.${Buffer.from(JSON.stringify({ role: "authenticated", exp: 1 })).toString("base64url")}.x` })]) {
      await save(value);
      await assert.rejects(read());
    }
    await save(credential());
    await chmod(tokenFile, 0o644);
    await assert.rejects(read(), /private regular file/);
    await chmod(tokenFile, 0o600);
    const link = path.join(loaded.temporary, "linked.json");
    await symlink(tokenFile, link);
    await assert.rejects(loaded.module.readPraxaConnectorAccessToken({ ...config, tokenFile: link }, { backendUrl: origin }), /private regular file/);
  } finally { await loaded.dispose(); }
});

test("host auth never exposes Praxa credentials to inference defaults, Cursor, or peek consumers", async () => {
  const loaded = await load("source/host/extensions/auth/auth-service.ts");
  let service;
  try {
    const tokenFile = path.join(loaded.temporary, "credential.json");
    await writeFile(tokenFile, JSON.stringify(credential()), { mode: 0o600 });
    service = loaded.module.createHostAuthService({
      env: { PRAXA_API_ORIGIN: origin, PRAXA_CONNECTOR_TOKEN_FILE: tokenFile },
      log: () => {},
      clock: { schedule: () => ({ dispose() {} }) },
      retry: { schedule: () => { throw new Error("Unexpected inference retry"); } },
      getMachineId: async () => "test-machine",
    });
    assert.equal(await service.getAccessToken({ backendUrl: `${origin}/api/connectors` }), "test-user-token");
    assert.equal(service.peekAccessToken(), null);
    await assert.rejects(service.getAccessToken(), loaded.module.SandCredentialsWaitingError);
    await assert.rejects(service.getAccessToken({ backendUrl: "https://api2.cursor.sh" }), loaded.module.SandCredentialsWaitingError);
    await rm(tokenFile);
    await assert.rejects(service.getAccessToken({ backendUrl: origin }), /private regular file/);
  } finally { service?.dispose(); await loaded.dispose(); }
});
