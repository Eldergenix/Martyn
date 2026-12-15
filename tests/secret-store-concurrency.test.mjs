import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL("../source/electron-main/secrets/secret-store.ts", import.meta.url))],
  bundle: true, platform: "node", format: "cjs", target: "node22", write: false,
  plugins: [{ name: "unused-telemetry", setup(build) {
    build.onResolve({ filter: /(desktop-edge-failures|telemetry\/sentry)\.js$/ }, ({ path }) => ({ path, namespace: "unused-telemetry" }));
    build.onLoad({ filter: /.*/, namespace: "unused-telemetry" }, () => ({ contents: "export const reportDesktopEdgeFailure = () => {}; export const captureSandSentryWarning = () => {};", loader: "js" }));
  } }],
});
const codec = {
  isEncryptionAvailable: () => true,
  encryptString: value => Buffer.from(`encrypted:${value}`),
  decryptString: value => {
    const text = value.toString();
    if (!text.startsWith("encrypted:")) throw new Error("Invalid encrypted test value");
    return text.slice("encrypted:".length);
  },
};
function loadStore(directory) {
  const electron = { app: { isPackaged: true, getPath: () => directory }, safeStorage: codec };
  const module = { exports: {} };
  new Function("require", "module", "exports", outputFiles[0].text)(name => name === "electron" ? electron : require(name), module, module.exports);
  return module.exports;
}

test("independent GUI and worker vault instances preserve concurrent updates and reread external deletion", async () => {
  const directory = await mkdtemp(join(tmpdir(), "praxa-secret-shared-"));
  try {
    const { DesktopSecretStore, SECRETS_FILENAME } = loadStore(directory);
    const filePath = join(directory, SECRETS_FILENAME);
    const first = new DesktopSecretStore({ filePath, safeStorage: codec, isPackaged: true });
    const second = new DesktopSecretStore({ filePath, safeStorage: codec, isPackaged: true });
    assert.equal(await first.readSecret("session"), null);
    assert.equal(await second.readSecret("session"), null);
    await Promise.all(Array.from({ length: 12 }, (_, index) => (index % 2 ? first : second).writeSecret(`secret-${index}`, `value-${index}`)));
    for (let index = 0; index < 12; index++) assert.equal(await first.readSecret(`secret-${index}`), `value-${index}`);
    await first.writeSecret("session", "old-session");
    assert.equal(await second.readSecret("session"), "old-session");
    await first.deleteSecret("session");
    assert.equal(await second.readSecret("session"), null);
    if (process.platform !== "win32") assert.equal((await stat(filePath)).mode & 0o777, 0o600);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("module secret functions share fresh atomic mutations with DesktopSecretStore", async () => {
  const directory = await mkdtemp(join(tmpdir(), "praxa-secret-module-"));
  try {
    const store = loadStore(directory);
    const filePath = join(directory, store.SECRETS_FILENAME);
    const worker = new store.DesktopSecretStore({ filePath, safeStorage: codec, isPackaged: true });
    assert.equal(store.getSecretStorePath(), filePath);
    assert.equal(await store.readSecret("session"), null);
    await Promise.all([store.writeSecret("module-value", "foreground"), worker.writeSecret("worker-value", "background")]);
    assert.equal(await store.readSecret("worker-value"), "background");
    assert.equal(await worker.readSecret("module-value"), "foreground");
    await store.writeSecret("session", "signed-in");
    assert.equal(await worker.readSecret("session"), "signed-in");
    await worker.deleteSecret("session");
    assert.equal(await store.readSecret("session"), null);
    const onDisk = JSON.parse(await readFile(filePath, "utf8"));
    assert.deepEqual(Object.keys(onDisk).sort(), ["module-value", "worker-value"]);
    assert.equal(JSON.stringify(onDisk).includes("foreground"), false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
