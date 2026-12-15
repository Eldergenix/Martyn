import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

test("connector tool restrictions and instructions survive restart and clear for another account", async () => {
  const directory = await mkdtemp(join(tmpdir(), "praxa-connector-settings-"));
  try {
    const output = join(directory, "settings.mjs");
    await build({ entryPoints: ["source/shared/node/settings/sand-settings-store.ts"], outfile: output, bundle: true, platform: "node", format: "esm" });
    const { SandSettingsStore } = await import(pathToFileURL(output).href);
    const location = join(directory, "settings.json");
    const settings = new SandSettingsStore(location);
    settings.scopeToAccount("user-a");
    settings.setMcpDisabledToolsByServerId({ "praxa:gmail": ["COMPOSIO_EXECUTE_TOOL"], "42": ["existing_tool"], "praxa:../bad": ["invalid"] });
    settings.setMcpCustomInstructionByServerId({ serverId: "praxa:gmail", displayName: "Gmail", value: "Use the work account", mirrorLegacyName: false });
    const restored = new SandSettingsStore(location);
    assert.deepEqual(restored.getMcpDisabledToolsByServerId(), { "praxa:gmail": ["COMPOSIO_EXECUTE_TOOL"], "42": ["existing_tool"] });
    assert.equal(restored.getMcpCustomInstructionsByServerId()["praxa:gmail"], "Use the work account");
    restored.scopeToAccount("user-b");
    assert.deepEqual(restored.getMcpDisabledToolsByServerId(), {});
    assert.deepEqual(restored.getMcpCustomInstructionsByServerId(), {});
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("incomplete connector installations survive restart, isolate accounts, and persist uninstall", async () => {
  const directory = await mkdtemp(join(tmpdir(), "praxa-connector-installs-"));
  let adapter;
  try {
    const output = join(directory, "runtime.mjs");
    await build({ stdin: { contents: `
      export { SandSettingsStore } from "./source/shared/node/settings/sand-settings-store.ts";
      export { PraxaConnectorAdapter } from "./source/shared/node/praxa-connectors.ts";
    `, resolveDir: process.cwd(), loader: "ts" }, outfile: output, bundle: true, platform: "node", format: "esm", logLevel: "silent" });
    const { SandSettingsStore, PraxaConnectorAdapter } = await import(pathToFileURL(output).href);
    const location = join(directory, "settings.json");
    let owner = "account-one";
    const catalog = [{ slug: "gdrive", name: "Google Drive", description: "Files" }, { slug: "google_docs", name: "Google Docs", description: "Documents" }];
    const createAdapter = () => new PraxaConnectorAdapter({
      apiOrigin: "https://api.example.test", settingsStore: new SandSettingsStore(location),
      getAccessToken: async () => `header.${Buffer.from(JSON.stringify({ sub: owner })).toString("base64url")}.signature`,
      fetch: async (_url, init) => {
        assert.equal(init.method, "GET", "saving plugin selection must not start OAuth or create a provider connection");
        return Response.json({ userId: owner, catalog, connections: [] });
      },
    });
    adapter = createAdapter();
    await adapter.installEntry({ entryId: "praxa:gdrive" });
    await adapter.installEntry({ entryId: "praxa:google_docs" });
    adapter.dispose();
    adapter = createAdapter();
    const restored = await adapter.listServers();
    assert.deepEqual(restored.servers.map(({ id, status }) => ({ id, status })), [
      { id: "praxa:gdrive", status: "needsAuth" }, { id: "praxa:google_docs", status: "needsAuth" },
    ]);
    owner = "account-two";
    assert.deepEqual(await adapter.listEffectivePlugins(), []);
    owner = "account-one";
    assert.deepEqual((await adapter.listEffectivePlugins()).map(({ pluginId }) => pluginId), ["praxa:gdrive", "praxa:google_docs"]);
    await adapter.uninstallPlugin("praxa:gdrive");
    adapter.dispose();
    adapter = createAdapter();
    assert.deepEqual((await adapter.listServers()).servers.map(({ id }) => id), ["praxa:google_docs"]);
    assert.throws(() => new SandSettingsStore(location).getPraxaConnectorInstallSlugs("../other-account"), /verified account scope/);
  } finally {
    adapter?.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});
