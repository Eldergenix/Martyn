import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

test("a retained selection survives a cloud roster arriving before its import acknowledgement", async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-import-selection-"));
  try {
    const outfile = path.join(temporary, "selection.mjs");
    await build({ entryPoints: [fileURLToPath(new URL("../frontend/src/recovered/features/roster/selection-state.ts", import.meta.url))],
      outfile, bundle: true, platform: "node", format: "esm", target: "node22" });
    const { createRosterSelectionStore } = await import(pathToFileURL(outfile).href);
    const writes = [];
    const store = createRosterSelectionStore({
      read: async account => account === "owner" ? { kind: "envelope", schemaVersion: 1, value: { agentId: "legacy-chat" } } : { kind: "absent" },
      write: async (account, value) => writes.push({ account, value }), clear: async () => {},
    });
    await store.restore("owner");
    store.reconcile({ agentIds: ["cloud-default"], isRosterComplete: true, deferMissingSelection: true });
    assert.equal(store.get().currentAgentId, "legacy-chat");
    assert.equal(writes.length, 0, "A roster refresh must not overwrite the retained selection during import.");
    store.select("other-legacy-chat");
    store.settle("other-legacy-chat");
    assert.equal(store.get().currentAgentId, "other-legacy-chat", "An early transcript failure must preserve a pending import selection.");
    store.select("imported-chat");
    store.reconcile({ agentIds: ["cloud-default", "imported-chat"], isRosterComplete: true });
    store.settle("imported-chat");
    assert.equal(store.get().currentAgentId, "imported-chat");
    await store.restore("owner");
    store.reconcile({ agentIds: ["cloud-default"], isRosterComplete: true });
    assert.equal(store.get().currentAgentId, "cloud-default", "A failed or empty import releases the ordinary fallback.");
    await store.restore("another-owner");
    assert.equal(store.get().currentAgentId, null);
    store.dispose();
  } finally { await rm(temporary, { recursive: true, force: true }); }
});

test("a delayed saved selection cannot replace a chat selected during startup", async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-selection-startup-"));
  try {
    const outfile = path.join(temporary, "selection.mjs");
    await build({ entryPoints: [fileURLToPath(new URL("../frontend/src/recovered/features/roster/selection-state.ts", import.meta.url))],
      outfile, bundle: true, platform: "node", format: "esm", target: "node22" });
    const { createRosterSelectionStore } = await import(pathToFileURL(outfile).href);
    let finishRead;
    let notifyRead;
    const enteredRead = new Promise(resolve => { notifyRead = resolve; });
    const saved = new Promise(resolve => { finishRead = resolve; });
    const writes = [];
    const store = createRosterSelectionStore({
      read: async () => { notifyRead(); return saved; },
      write: async (account, value) => writes.push({ account, value }), clear: async () => {},
    });
    const restoring = store.restore("owner");
    await enteredRead;
    store.select("new-chat");
    finishRead({ kind: "envelope", schemaVersion: 1, value: { agentId: "old-chat" } });
    await restoring;
    assert.equal(store.get().currentAgentId, "new-chat");
    assert.equal(store.get().isLoadPending, true);
    store.reconcile({ agentIds: ["old-chat", "new-chat"], isRosterComplete: true });
    store.settle("new-chat");
    assert.equal(store.get().currentAgentId, "new-chat");
    assert.deepEqual(writes.map(write => write.value.currentAgentId), ["new-chat"]);
    store.dispose();
  } finally { await rm(temporary, { recursive: true, force: true }); }
});
