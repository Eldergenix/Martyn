import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { build } from "esbuild";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-scoped-composer-"));
const outfile = path.join(directory, "providers.mjs");
await build({
  stdin: {
    contents: `export * from "./frontend/src/recovered/features/conversation/workspace/scoped-composer-provider-owner.ts";
      export { createEditorSuggestionController } from "./frontend/src/recovered/features/conversation/workspace/editor-suggestion-provider.ts";
      export { createEditorMcpReferenceProvider } from "./frontend/src/recovered/features/conversation/workspace/editor-mcp-reference-provider.ts";
      export { createPluginReferenceCatalog } from "./frontend/src/recovered/features/plugins/overlay/plugin-reference-catalog.ts";
      export { composerContextNode } from "./frontend/src/recovered/features/conversation/workspace/composer-context-provider.ts";`,
    resolveDir: process.cwd(), loader: "ts"
  },
  outfile, bundle: true, format: "esm", platform: "node"
});
const { createScopedComposerProviderOwner, createEditorSuggestionController, createEditorMcpReferenceProvider, createPluginReferenceCatalog, composerContextNode } = await import(pathToFileURL(outfile).href);
after(() => rm(directory, { recursive: true, force: true }));

const agents = [{ id: "one", name: "One" }, { id: "two", name: "Two" }, { id: "group", name: "Group", isGroup: true, memberIds: ["one", "two"] }];
const skill = id => ({ id: `skill:${id}`, name: `Skill ${id}`, trigger: null, isEnabledForAgent: true });
const serverState = id => ({ servers: [{ id, serverIdentifier: "gmail", rowServerIdentifier: "gmail", name: "Gmail", accountKey: "work", status: "connected" }] });
const catalog = [{ id: "gmail", name: "Gmail", iconUrl: "https://example.com/gmail.png" }];
const contextPage = { key: "local:page", category: "pages", label: "Shared local page", icon: "page", insert: { type: "context", providerId: "local-workspace", kind: "page", id: "page", label: "Shared local page" } };
const file = { agentId: "one", entryId: "file", fileName: "owned.txt", ext: "txt", mime: "text/plain", kind: "file", timestampMs: 1, width: null, height: null };

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function emojiCatalog() {
  let disposals = 0;
  return {
    store: {
      getSnapshot: () => ({ status: "ready", catalog: { categories: [], skinTones: [], subgroups: [] } }),
      subscribe: () => () => {}, load: async () => ({ categories: [], skinTones: [], subgroups: [] }),
      reset() {}, dispose() { disposals += 1; }
    },
    disposals: () => disposals
  };
}

function appSource(list = async () => serverState("gmail-work")) {
  const listeners = new Set();
  return {
    list, catalog: async () => catalog,
    onAuthCompleted(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    listeners
  };
}

test("plugin reference catalog preserves registered metadata and fences scoped refreshes", async () => {
  const entry = (id, name, displayName) => ({ id, name, displayName, description: "Registered plugin", category: "Plugins", connectors: [], skills: [] });
  const metadata = [{ ...entry("registered:disabled", "disabled-name", "Disabled install"), iconUrl: "https://example.test/plugin.png" },
    entry("registered:uninstalled", "uninstalled-name", "Reference only")];
  let read = async () => metadata, reads = 0, installReads = 0;
  const source = appSource();
  source.catalog = () => { reads += 1; return read(); };
  source.effectivePlugins = async () => { installReads += 1; return [{ pluginId: "registered:disabled", isEnabled: false }]; };
  const resource = createPluginReferenceCatalog(source);
  let notifications = 0;
  const stop = resource.subscribe(() => { notifications += 1; });
  try {
    const initial = resource.getSnapshot();
    assert.strictEqual(initial, resource.getSnapshot());
    assert.deepEqual(initial, { scopeKey: null, status: "unavailable", entries: [] });
    assert.strictEqual(await resource.refresh(), initial); assert.equal(reads, 0);
    resource.setScope("account-a:1:e2b");
    assert.equal(resource.getSnapshot().status, "idle");
    const ready = await resource.refresh();
    assert.strictEqual(ready, resource.getSnapshot());
    assert.equal(ready.status, "ready"); assert.equal(installReads, 0);
    assert.deepEqual(ready.entries, [
      { id: "registered:disabled", name: "disabled-name", displayName: "Disabled install", iconUrl: "https://example.test/plugin.png" },
      { id: "registered:uninstalled", name: "uninstalled-name", displayName: "Reference only" },
    ]);
    assert.ok(Object.isFrozen(ready)); assert.ok(Object.isFrozen(ready.entries));
    assert.ok(ready.entries.every(Object.isFrozen));
    metadata[0].displayName = "Changed upstream"; metadata[0].iconUrl = "https://example.test/changed.png";
    assert.equal(ready.entries[0].displayName, "Disabled install");
    assert.equal(ready.entries[0].iconUrl, "https://example.test/plugin.png");
    resource.setScope("account-a:1:e2b"); assert.strictEqual(resource.getSnapshot(), ready);
    read = async () => { throw new Error("Catalog unavailable"); };
    const failure = resource.refresh();
    assert.equal(resource.getSnapshot().status, "loading"); assert.strictEqual(resource.getSnapshot().entries, ready.entries);
    assert.equal((await failure).status, "failed"); assert.strictEqual(resource.getSnapshot().entries, ready.entries);
    const first = deferred(), second = deferred(); let request = 0;
    read = () => [first.promise, second.promise][request++];
    const older = resource.refresh(), newer = resource.refresh();
    second.resolve([entry("registered:newest", "newest-name", "Newest")]);
    const newest = await newer, settledNotifications = notifications;
    first.resolve([entry("registered:older", "older-name", "Older")]);
    assert.strictEqual(await older, newest); assert.strictEqual(resource.getSnapshot(), newest);
    assert.equal(notifications, settledNotifications); assert.equal(newest.entries[0].id, "registered:newest");
    const oldScope = deferred(); read = () => oldScope.promise;
    const abandoned = resource.refresh();
    resource.setScope("account-b:2:local");
    assert.deepEqual(resource.getSnapshot(), { scopeKey: "account-b:2:local", status: "idle", entries: [] });
    read = async () => [entry("registered:current", "current-name", "Current")];
    const current = await resource.refresh();
    oldScope.resolve(metadata);
    assert.strictEqual(await abandoned, current); assert.strictEqual(resource.getSnapshot(), current);
    assert.deepEqual(current.entries, [{ id: "registered:current", name: "current-name", displayName: "Current" }]);
    const beforeReset = deferred(); read = () => beforeReset.promise;
    const resetRead = resource.refresh(); resource.reset();
    assert.deepEqual(resource.getSnapshot(), { scopeKey: "account-b:2:local", status: "idle", entries: [] });
    read = async () => [];
    const empty = await resource.refresh(); assert.equal(empty.status, "empty");
    beforeReset.resolve(metadata); assert.strictEqual(await resetRead, empty);
    const beforeDispose = deferred(); read = () => beforeDispose.promise;
    const disposedRead = resource.refresh(); resource.dispose();
    const disposed = resource.getSnapshot(), completedReads = reads;
    assert.deepEqual(disposed, { scopeKey: null, status: "unavailable", entries: [] });
    beforeDispose.resolve(metadata); assert.strictEqual(await disposedRead, disposed);
    resource.setScope("account-c:3:e2b"); resource.reset();
    assert.strictEqual(await resource.refresh(), disposed); assert.equal(reads, completedReads);
  } finally { stop(); resource.dispose(); }
});

test("app catalog snapshots retain legacy metadata without borrowing visible server labels", async () => {
  let state = { servers: [] }, failed = false, pending;
  let metadata = [{ id: "gmail", name: "gmail", displayName: "Gmail", iconUrl: "https://example.test/mail.png" },
    { id: "calendar", name: "Calendar" }, { id: "label-only", name: "Gmail" }];
  const source = appSource(() => pending?.promise ?? Promise.resolve(state));
  source.catalog = async () => { if (failed) throw new Error("Catalog unavailable"); return metadata; };
  const provider = createEditorMcpReferenceProvider(source);
  const entry = id => provider.getAppCatalogSnapshot().entries.find(value => value.id === id);
  try {
    provider.setScope({ accountKey: "account-a", agentId: "one" });
    assert.strictEqual(provider.getAppCatalogSnapshot(), provider.getAppCatalogSnapshot());
    await provider.refresh();
    const first = provider.getAppCatalogSnapshot();
    assert.deepEqual({ accountKey: first.accountKey, agentId: first.agentId, status: first.status },
      { accountKey: "account-a", agentId: "one", status: "ready" });
    assert.deepEqual(first.entries.map(value => value.name), ["Gmail", "Calendar", "Gmail"]);
    assert.ok(first.entries.every(value => value.navigationAttrs === undefined));
    assert.deepEqual(provider.getRows(), []); assert.equal(provider.getSnapshot().status, "empty");
    assert.ok(Object.isFrozen(first)); assert.ok(Object.isFrozen(first.entries)); assert.ok(Object.isFrozen(first.entries[0]));
    metadata[0].displayName = "Changed upstream";
    assert.equal(first.entries[0].name, "Gmail");
    metadata[0].displayName = "Gmail";
    state = { servers: [{ ...serverState("opaque-server").servers[0], serverIdentifier: "GMAIL", rowServerIdentifier: "gmail" }] };
    await provider.refresh();
    assert.equal(entry("gmail").navigationAttrs, undefined);
    assert.equal(entry("label-only").navigationAttrs, undefined);
    state = { servers: [serverState("gmail-work").servers[0],
      { ...serverState("calendar").servers[0], serverIdentifier: "opaque-calendar", rowServerIdentifier: "opaque-calendar", name: "Different visible name" }] };
    await provider.refresh();
    assert.deepEqual(entry("gmail").navigationAttrs, { nodeType: "contextReference", kind: "app", id: "gmail",
      providerIdentifier: "gmail", serverId: "gmail-work" });
    assert.deepEqual(entry("calendar").navigationAttrs, { nodeType: "contextReference", kind: "app", id: "opaque-calendar",
      providerIdentifier: "opaque-calendar", serverId: "calendar" });
    assert.ok(Object.isFrozen(entry("gmail").navigationAttrs));
    state.servers.push({ ...serverState("gmail-personal").servers[0], accountKey: "personal" });
    await provider.refresh();
    assert.equal(entry("gmail").navigationAttrs, undefined);
    assert.equal(entry("calendar").navigationAttrs.serverId, "calendar");
    const retainedRows = provider.getRows();
    failed = true; await provider.refresh();
    assert.equal(provider.getAppCatalogSnapshot().status, "failed");
    assert.equal(entry("calendar").name, "Calendar"); assert.equal(entry("calendar").navigationAttrs, undefined);
    assert.deepEqual(provider.getRows(), retainedRows);
    failed = false; pending = deferred();
    const captured = pending, old = provider.refresh();
    assert.equal(provider.getAppCatalogSnapshot().status, "loading"); assert.equal(entry("gmail").name, "Gmail");
    provider.setScope({ accountKey: "account-b", agentId: "two" });
    assert.deepEqual(provider.getAppCatalogSnapshot().entries, []);
    pending = undefined; metadata = [{ id: "current", name: "Current app" }]; state = { servers: [] };
    await provider.refresh(); const current = provider.getAppCatalogSnapshot();
    captured.resolve(serverState("gmail-old"));
    assert.equal((await old).status, "cancelled"); assert.strictEqual(provider.getAppCatalogSnapshot(), current);
    assert.deepEqual(current.entries, [{ id: "current", name: "Current app" }]);
    provider.noteReconnect();
    assert.deepEqual(provider.getAppCatalogSnapshot().entries, []);
    provider.reset(); assert.deepEqual(provider.getAppCatalogSnapshot().entries, []);
    provider.dispose();
    assert.deepEqual(provider.getAppCatalogSnapshot(), { accountKey: null, agentId: null, status: "unavailable", entries: [] });
    assert.equal(current.accountKey, "account-b");
    assert.equal(source.listeners.size, 0);
  } finally { provider.dispose(); }
});

test("app catalog navigation preserves eligible canonical account selection and revision ownership", async () => {
  const gmailA = "11111111-1111-4111-8111-111111111111", gmailB = "22222222-2222-4222-8222-222222222222";
  const inboxId = "33333333-3333-4333-8333-333333333333";
  const account = (id, toolkit, revision, status = "connected") => ({ id, toolkit, label: `${toolkit} account`, revision,
    status, grantedScopes: ["read"], scopeState: "known", verifiedAt: null });
  let value = { conversationId: "canonical-chat-a", catalog: { availability: "known", toolkits: [
    { slug: "gmail", name: "Gmail", authAvailable: true, permittedActions: ["read"] },
    { slug: "calendar", name: "Calendar", authAvailable: true, permittedActions: ["read"] },
    { slug: "agent_inbox", name: "Agent inbox", authAvailable: true, permittedActions: ["read"] }] },
    inventory: { availability: "known", accounts: [], selectedByToolkit: {} } };
  let pending;
  const provider = createEditorMcpReferenceProvider({
    list: async () => { throw new Error("No legacy inventory reads"); }, catalog: async () => { throw new Error("No legacy catalog reads"); },
    onAuthCompleted: () => () => {}, connections: async () => pending?.promise ?? value,
    connectionIcon: toolkit => `https://example.test/${toolkit}.png`
  });
  const entry = id => provider.getAppCatalogSnapshot().entries.find(row => row.id === id);
  try {
    provider.setScope({ accountKey: "account-a", agentId: "one" }); await provider.refresh();
    assert.equal(provider.getSnapshot().status, "empty"); assert.equal(provider.getAppCatalogSnapshot().status, "ready");
    assert.deepEqual(provider.getAppCatalogSnapshot().entries.map(row => row.id), ["gmail", "calendar", "agent_inbox"]);
    assert.equal(entry("gmail").iconUrl, "https://example.test/gmail.png");
    assert.ok(provider.getAppCatalogSnapshot().entries.every(row => row.navigationAttrs === undefined));
    value.inventory.accounts = [account(gmailA, "gmail", 0), account(gmailB, "gmail", 7), account("expired", "calendar", 2, "expired")];
    await provider.refresh(); assert.equal(entry("gmail").navigationAttrs, undefined);
    assert.equal(entry("calendar").navigationAttrs, undefined); assert.equal(provider.getRows().length, 2);
    value.inventory.selectedByToolkit = { gmail: { accountId: gmailB, revision: 7 } }; await provider.refresh();
    assert.deepEqual(entry("gmail").navigationAttrs, { nodeType: "contextReference", kind: "app", id: gmailB,
      providerIdentifier: gmailB, providerId: "praxa-connected-account", accountId: gmailB, accountToolkit: "gmail",
      accountRevision: 7, conversationId: "canonical-chat-a" });
    const accepted = provider.getAppCatalogSnapshot();
    assert.ok(Object.isFrozen(entry("gmail").navigationAttrs));
    value.inventory.selectedByToolkit.gmail.revision = 6; await provider.refresh();
    assert.equal(entry("gmail").navigationAttrs, undefined); assert.equal(accepted.entries[0].navigationAttrs.accountRevision, 7);
    value.inventory.selectedByToolkit.gmail.revision = 7; value.inventory.accounts[1].status = "expired";
    await provider.refresh(); assert.equal(entry("gmail").navigationAttrs, undefined);
    value.inventory.selectedByToolkit = {}; await provider.refresh();
    assert.equal(entry("gmail").navigationAttrs.accountId, gmailA); assert.equal(entry("gmail").navigationAttrs.accountRevision, 0);
    value.inventory.availability = "unknown"; value.inventory.accounts.push(account(inboxId, "agent_inbox", 4));
    await provider.refresh(); assert.equal(entry("gmail").navigationAttrs, undefined);
    assert.equal(entry("agent_inbox").navigationAttrs.accountId, inboxId);
    value.catalog.availability = "unknown"; await provider.refresh();
    assert.equal(provider.getAppCatalogSnapshot().status, "unavailable"); assert.equal(entry("calendar").name, "Calendar");
    pending = deferred(); const captured = pending, old = provider.refresh();
    provider.setScope({ accountKey: "account-b", agentId: "two" });
    assert.deepEqual(provider.getAppCatalogSnapshot().entries, []);
    pending = undefined; value = { ...value, conversationId: "canonical-chat-b",
      catalog: { availability: "known", toolkits: [{ slug: "calendar", name: "New account calendar", authAvailable: true, permittedActions: ["read"] }] },
      inventory: { availability: "known", accounts: [], selectedByToolkit: {} } };
    await provider.refresh(); const current = provider.getAppCatalogSnapshot();
    captured.resolve({ conversationId: "canonical-chat-a", catalog: { availability: "known", toolkits: [{ slug: "gmail", name: "Old account mail", authAvailable: true, permittedActions: ["read"] }] },
      inventory: { availability: "known", accounts: [account(gmailB, "gmail", 7)], selectedByToolkit: {} } });
    assert.equal((await old).status, "cancelled"); assert.strictEqual(provider.getAppCatalogSnapshot(), current);
    assert.deepEqual(current.entries, [{ id: "calendar", name: "New account calendar", iconUrl: "https://example.test/calendar.png" }]);
  } finally { provider.dispose(); }
});

test("canonical account references share picker and mention identity without borrowing stale chat accounts", async () => {
  const oldRead = deferred();
  const reads = [];
  let availability = "known", failed = false;
  const account = (id, toolkit, status = "connected") => ({ id, toolkit, label: `${id}@example.test`, revision: 0,
    status, grantedScopes: ["read"], scopeState: "known", verifiedAt: null });
  const snapshot = id => ({ conversationId: `canonical-${id}`, catalog: { availability: "known",
    toolkits: [{ slug: "gmail", name: "Gmail", authAvailable: true, permittedActions: ["read"] }] },
    inventory: { availability, accounts: [account(`gmail-${id}`, "gmail"), account(`inbox-${id}`, "agent_inbox"),
      account("expired", "gmail", "expired")], selectedByToolkit: { gmail: { accountId: `gmail-${id}`, revision: 0 } } } });
  const owner = createScopedComposerProviderOwner({
    source: { listAgents: async () => agents, getAgentWorkflows: async () => [] }, catalogStore: emojiCatalog().store,
    apps: { list: async () => { throw new Error("Legacy connector IDs must not be read"); },
      catalog: async () => { throw new Error("Legacy catalog must not be read"); }, onAuthCompleted: () => () => {},
      connections: async scope => { reads.push({ ...scope }); if (scope.agentId === "one") return oldRead.promise;
        if (failed) throw new Error("Canonical inventory unavailable"); return snapshot(scope.agentId); },
      connectionIcon: toolkit => `https://example.test/${toolkit}.png` }
  });
  const apps = () => owner.providers.context.getSections("").find(section => section.category === "apps");
  try {
    owner.setScope({ accountKey: "account", agentId: "one" }); owner.setConnected(true);
    const previous = owner.refresh();
    owner.setScope({ accountKey: "account", agentId: "two" }); await owner.refresh();
    const entry = apps().entries[0], mentioned = owner.providers.mention.getMcpReferences()[0];
    assert.equal(entry.label, "Gmail"); assert.match(entry.detail, /gmail-two@example.test/);
    assert.equal(entry.iconUrl, "https://example.test/gmail.png");
    assert.deepEqual(entry.insert, mentioned.insert);
    assert.deepEqual(composerContextNode(entry).attrs, { label: "Gmail", iconUrl: "https://example.test/gmail.png",
      provenance: "gmail-two@example.test", kind: "app", id: "gmail-two", providerIdentifier: "gmail-two",
      providerId: "praxa-connected-account", accountId: "gmail-two", accountToolkit: "gmail", accountRevision: 0,
      conversationId: "canonical-two" });
    assert.equal(apps().entries.some(entry => entry.insert.accountId === "expired"), false);
    oldRead.resolve(snapshot("one")); await previous;
    assert.equal(apps().entries[0].insert.accountId, "gmail-two");
    availability = "unknown"; await owner.refresh();
    assert.deepEqual(apps().entries.map(entry => entry.insert.accountId), ["inbox-two"]);
    failed = true; await owner.refresh();
    assert.deepEqual(apps().entries, []); assert.equal(apps().emptyState, "Unable to load apps");
    owner.setScope({ accountKey: "new-account", agentId: null }); failed = false; await owner.refresh();
    assert.deepEqual(apps().entries, []);
    assert.ok(reads.every(read => read.accountKey === "account" && read.agentId !== null));
  } finally { owner.dispose(); }
});

test("side composers keep independent private skills, group rules and exact app identities", async () => {
  const requests = [];
  const source = { listAgents: async () => agents, getAgentWorkflows: async ({ id }) => { requests.push(id); return [skill(id)]; } };
  const emoji = emojiCatalog();
  const recentEmojis = ["😊"];
  const recents = {
    get: () => ({ mentionRecents: [{ category: "assistants", id: "two" }], emojiRecents: recentEmojis }),
    recordEmojiRecent: id => recentEmojis.unshift(id)
  };
  const options = { source, apps: appSource(), catalogStore: emoji.store, recents,
    sources: [{ id: "pages", category: "pages", title: "Pages", getEntries: () => [contextPage] }] };
  const first = createScopedComposerProviderOwner(options);
  const second = createScopedComposerProviderOwner(options);
  try {
    first.setScope({ accountKey: "account", agentId: "one", allowEveryone: false });
    second.setScope({ accountKey: "account", agentId: "two" });
    first.setConnected(true);
    second.setConnected(true);
    await Promise.all([first.refresh(), second.refresh()]);
    assert.deepEqual(requests.sort(), ["one", "two"]);
    assert.deepEqual(first.providers.workflow.getWorkflows().map(value => value.id), ["skill:one"]);
    assert.deepEqual(second.providers.workflow.getWorkflows().map(value => value.id), ["skill:two"]);
    assert.equal(first.providers.mention.getMembers().some(value => value.id === "__everyone__"), false);
    assert.equal(second.providers.mention.getMembers().some(value => value.id === "__everyone__"), true);
    assert.equal(first.providers.mention.getMembers()[0].id, "two");
    assert.equal(first.providers.mention.getMembers().find(value => value.id === "group").icon.type, "group");
    const app = first.providers.context.getSections("").find(section => section.category === "apps").entries[0];
    assert.equal(app.insert.id, "gmail");
    assert.equal(app.insert.serverId, "gmail-work");
    assert.equal(first.providers.mention.getMcpReferences()[0].insert.id, "mcp:gmail-work");
    assert.equal(first.providers.context.getSections("").find(section => section.id === "pages").entries[0], contextPage);
    assert.deepEqual(first.providers.emoji.getRecents(), ["😊"]);
    first.providers.emoji.recordRecent("😀");
    assert.deepEqual(second.providers.emoji.getRecents(), ["😀", "😊"]);
    assert.equal(first.providers.prReference, undefined);
    first.dispose();
    assert.deepEqual(second.providers.workflow.getWorkflows().map(value => value.id), ["skill:two"]);
    assert.equal(emoji.disposals(), 0);
  } finally { first.dispose(); second.dispose(); }
});

test("a Home scope has members but never borrows the first agent's private workflows", async () => {
  const requests = [];
  const controller = createEditorSuggestionController({
    listAgents: async () => agents,
    getAgentWorkflows: async ({ id }) => { requests.push(id); return [skill(id)]; }
  });
  try {
    controller.setScope({ accountKey: "account", agentId: null });
    await controller.refresh();
    assert.equal(controller.mentionRows("").some(value => value.id === "one"), true);
    assert.deepEqual(controller.workflowRows(""), []);
    assert.deepEqual(requests, []);
    controller.setScope({ accountKey: "account", agentId: "two" });
    await controller.refresh();
    assert.deepEqual(controller.workflowRows("").map(value => value.id), ["skill:two"]);
    assert.deepEqual(requests, ["two"]);
  } finally { controller.dispose(); }
});

test("late reads cannot cross a chat or account generation and disconnect clears candidates", async () => {
  const oldSkills = deferred();
  const oldApps = deferred();
  const oldFiles = deferred();
  const oldPages = deferred();
  const transportListeners = new Set();
  const sourceListeners = new Set();
  let appReads = 0;
  let searchedSignal;
  const apps = appSource(() => ++appReads === 1 ? oldApps.promise : Promise.resolve(serverState("gmail-current")));
  const owner = createScopedComposerProviderOwner({
    source: {
      listAgents: async () => agents,
      getAgentWorkflows: ({ id }) => id === "one" ? oldSkills.promise : Promise.resolve([skill(id)]),
      subscribeTransportState(listener) { transportListeners.add(listener); return { dispose() { transportListeners.delete(listener); } }; }
    },
    apps, catalogStore: emojiCatalog().store,
    isFileSearchAvailable: () => true, searchMedia: () => oldFiles.promise,
    sources: [{ id: "page-search", category: "pages", title: "Pages", search: (_query, signal) => { searchedSignal = signal; return oldPages.promise; },
      subscribe(listener) { sourceListeners.add(listener); return () => sourceListeners.delete(listener); } }]
  });
  try {
    owner.setScope({ accountKey: "account-a", agentId: "one" });
    for (const listener of transportListeners) listener("connected");
    const previous = owner.refresh();
    owner.setScope({ accountKey: "account-a", agentId: "two" });
    await owner.refresh();
    oldSkills.resolve([skill("one")]);
    oldApps.resolve(serverState("gmail-old"));
    await previous;
    assert.deepEqual(owner.providers.workflow.getWorkflows().map(value => value.id), ["skill:two"]);
    assert.equal(owner.providers.mention.getMcpReferences()[0].insert.id, "mcp:gmail-current");
    const signal = new AbortController().signal;
    const files = owner.providers.context.searchFiles("owned", signal);
    const pages = owner.providers.context.searchSections("owned", signal);
    owner.setScope({ accountKey: "account-b", agentId: "three" });
    owner.setScope({ accountKey: "account-a", agentId: "two" });
    assert.equal(searchedSignal.aborted, true);
    oldFiles.resolve([file]);
    oldPages.resolve([contextPage]);
    assert.deepEqual(await files, []);
    assert.deepEqual(await pages, []);
    await owner.refresh();
    for (const listener of transportListeners) listener("down");
    assert.deepEqual(owner.providers.workflow.getWorkflows(), []);
    assert.deepEqual(owner.providers.mention.getMcpReferences(), []);
    assert.deepEqual(owner.providers.context.getSections(""), []);
    owner.dispose();
    assert.equal(transportListeners.size, 0);
    assert.equal(sourceListeners.size, 0);
    assert.equal(apps.listeners.size, 0);
  } finally { owner.dispose(); }
});
