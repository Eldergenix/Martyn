import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test("latest main location restoration yields to explicit navigation and account generations", async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-workspace-navigation-"));
  let navigation;
  const pendingReads = [];
  try {
    const outfile = path.join(temporary, "navigation.mjs");
    await build({
      entryPoints: [fileURLToPath(new URL("../frontend/src/production/codex-workspace/workspace-navigation-state.ts", import.meta.url))],
      outfile, bundle: true, platform: "node", format: "esm", target: "node22"
    });
    const { createWorkspaceNavigationState, workspaceNavigationPersistenceKey } = await import(pathToFileURL(outfile).href);
    const records = new Map();
    const reads = [];
    const writes = [];
    const removals = [];
    const readPlans = new Map();
    const writeWaiters = new Map();
    const envelope = location => JSON.stringify({ schemaVersion: 1, value: location });
    const home = { page: "home", agentId: "" };
    const planRead = owner => {
      const started = deferred();
      const result = deferred();
      const plan = { started, result };
      readPlans.set(workspaceNavigationPersistenceKey(owner.accountKey), plan);
      pendingReads.push(result);
      return plan;
    };
    navigation = createWorkspaceNavigationState({
      read: async key => {
        reads.push(key);
        const plan = readPlans.get(key);
        if (plan) {
          readPlans.delete(key);
          plan.started.resolve();
          return plan.result.promise;
        }
        return records.get(key) ?? null;
      },
      write: async (key, value) => {
        records.set(key, value);
        writes.push({ key, value: JSON.parse(value) });
        writeWaiters.get(key)?.resolve();
        writeWaiters.delete(key);
      },
      remove: async key => { records.delete(key); removals.push(key); }
    });
    const navigateAndWait = async (owner, location) => {
      const written = deferred();
      writeWaiters.set(workspaceNavigationPersistenceKey(owner.accountKey), written);
      assert.equal(navigation.navigate(owner, location), true);
      await written.promise;
    };

    const ownerA = { accountKey: "owner.one", generation: 1 };
    navigation.beginAccount(ownerA);
    assert.equal(writes.length, 0, "Beginning an account must not overwrite its saved location with Home.");
    await navigateAndWait(ownerA, home);
    const applied = [];
    assert.equal(await navigation.restore(ownerA, location => applied.push(location)), null);
    assert.equal(reads.length, 0, "Even navigation to the existing location before restore begins blocks loading.");
    navigation.beginAccount(ownerA);
    assert.equal(navigation.get().navigationRevision, 1, "Repeated entry into the same owner must retain its navigation fence.");
    assert.deepEqual(writes[0], {
      key: workspaceNavigationPersistenceKey(ownerA.accountKey), value: { schemaVersion: 1, value: home }
    }, "Only the main location is persisted; account generation and panel state stay transient.");

    const ownerA2 = { ...ownerA, generation: 2 };
    navigation.beginAccount(ownerA2);
    const oldARead = planRead(ownerA2);
    const restoringA = navigation.restore(ownerA2, location => applied.push(location));
    await oldARead.started.promise;
    const calendar = { page: "calendar", agentId: "" };
    await navigateAndWait(ownerA2, calendar);
    oldARead.result.resolve(envelope({ page: null, agentId: "previous-chat" }));
    assert.equal(await restoringA, null);
    assert.deepEqual(navigation.get().location, calendar);
    assert.equal(applied.length, 0, "A delayed saved chat cannot replace navigation made during its read.");

    const ownerA3 = { ...ownerA, generation: 3 };
    navigation.beginAccount(ownerA3);
    const departingRead = planRead(ownerA3);
    const departingRestore = navigation.restore(ownerA3, location => applied.push(location));
    await departingRead.started.promise;
    const ownerB = { accountKey: "other-owner", generation: 4 };
    const unresolvedChat = { page: null, agentId: "retained-import-chat" };
    records.set(workspaceNavigationPersistenceKey(ownerB.accountKey), envelope(unresolvedChat));
    navigation.beginAccount(ownerB);
    assert.deepEqual(await navigation.restore(ownerB, location => applied.push(location)), unresolvedChat);
    assert.deepEqual(applied, [unresolvedChat], "A stored opaque chat ID is returned for the roster/import owner to resolve.");
    const readsAfterRestore = reads.length;
    assert.deepEqual(await navigation.restore(ownerB, () => assert.fail("A completed restore must not apply again.")), unresolvedChat);
    assert.equal(reads.length, readsAfterRestore, "The current owner loads its location once.");
    departingRead.result.resolve(envelope({ page: "plugins", agentId: "" }));
    assert.equal(await departingRestore, null);
    assert.deepEqual(navigation.get().location, unresolvedChat);
    assert.equal(navigation.navigate(ownerA3, calendar), false, "Departed accounts cannot write or navigate the current owner.");

    const ownerB5 = { ...ownerB, generation: 5 };
    navigation.beginAccount(ownerB5);
    const oldGenerationRead = planRead(ownerB5);
    const oldGenerationRestore = navigation.restore(ownerB5, location => applied.push(location));
    await oldGenerationRead.started.promise;
    const ownerB6 = { ...ownerB, generation: 6 };
    navigation.beginAccount(ownerB6);
    oldGenerationRead.result.resolve(envelope({ page: null, agentId: "older-generation-chat" }));
    assert.equal(await oldGenerationRestore, null);
    assert.deepEqual(navigation.get().location, home, "The same account's older generation cannot promote a delayed read.");
    assert.equal(navigation.navigate(ownerB5, calendar), false);

    const ownerC = { accountKey: "unknown-location-owner", generation: 7 };
    const ownerCKey = workspaceNavigationPersistenceKey(ownerC.accountKey);
    records.set(ownerCKey, envelope({ page: "unknown-page", agentId: "" }));
    navigation.beginAccount(ownerC);
    assert.deepEqual(await navigation.restore(ownerC, location => applied.push(location)), home);
    assert.deepEqual(removals, [ownerCKey]);
    assert.deepEqual(applied, [unresolvedChat, home]);
    assert.equal(writes.length, 2, "Restores and account transitions never create chats or persist an automatic fallback.");
  } finally {
    navigation?.dispose();
    for (const pending of pendingReads) pending.resolve(null);
    await rm(temporary, { recursive: true, force: true });
  }
});
