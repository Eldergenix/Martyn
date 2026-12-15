import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { before, after, test } from "node:test";
import { build } from "esbuild";

let directory, createAgentSetupService;
before(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "praxa-agent-setup-"));
  const outfile = path.join(directory, "service.mjs");
  await build({ entryPoints: ["source/electron-main/agent-setup/agent-setup-service.ts"], outfile, bundle: true, platform: "node", format: "esm", logLevel: "silent" });
  ({ createAgentSetupService } = await import(pathToFileURL(outfile).href));
});
after(async () => { await rm(directory, { recursive: true, force: true }); });
const google = { id: "google-1", slug: "gmail", toolkit: "gmail", name: "me@example.com", status: "ACTIVE", isDefault: true };
const tools = [
  { name: "gmail", providerIdentifier: "praxa:gmail:google-1", toolName: "GMAIL_FETCH_EMAILS" },
  { name: "other", providerIdentifier: "praxa:discord:discord-1", toolName: "LIST" },
  { name: "local", providerIdentifier: "custom:local", toolName: "READ" },
];
async function fixture() {
  const dataDir = await mkdtemp(path.join(directory, "case-"));
  const current = { account: "alice", connections: [google], catalog: [{ slug: "gmail", name: "Gmail", description: "Mail" }, { slug: "stripe", name: "Stripe", description: "Merchant API" }], auth: [], opened: [], changed: [], browserStarted: [], browserConfirmed: [], availableSessions: new Set(), cancelled: 0 };
  const options = {
    dataDir,
    getAccountScope: () => current.account,
    resolveAgentScope: async agentId => {
      if (agentId === "general") return null;
      if (!["agent-a", "agent-b", "chat-a", "agent-new"].includes(agentId)) throw new Error("Agent missing");
      return { agentId, ownerAgentId: agentId === "chat-a" ? "agent-a" : agentId, requiresSetup: agentId === "agent-new" };
    },
    connectors: {
      getAccountInventory: async () => ({ catalog: current.catalog, connections: current.connections }),
      authenticateServer: async (serverId, accountKey) => { current.auth.push({ serverId, accountKey }); return { status: "started", authorizationUrl: "https://accounts.google.com/auth" }; },
    },
    openAuthorizationUrl: async url => current.opened.push(url),
    onGrantsChanged: (agentId, account) => current.changed.push({ agentId, account }),
    startBrowserSignIn: async request => { current.browserStarted.push(request); return { sessionId: `session-${request.serviceId}` }; },
    confirmBrowserSignIn: async request => { current.browserConfirmed.push(request); current.availableSessions.add(request.sessionId); return { label: "My account" }; },
    isBrowserSessionAvailable: async sessionId => current.availableSessions.has(sessionId),
    cancelBrowserSignIn: async () => { current.cancelled++; },
  };
  return { dataDir, current, options, service: createAgentSetupService(options) };
}

test("setup creates per-agent grants, reuses connections without OAuth, and child chats inherit only their owner", async () => {
  const { service, current, options } = await fixture();
  assert.deepEqual(await service.filterTools("agent-a", tools), tools, "legacy agents retain their existing tools until setup begins");
  await service.dispatch("begin", { agentId: "agent-a" });
  assert.deepEqual(await service.filterTools("chat-a", tools), [tools[2]]);
  const enabled = await service.dispatch("connect", { agentId: "agent-a", serviceId: "google" });
  assert.equal(enabled.services.find(row => row.id === "google").connections[0].enabled, true);
  assert.equal(current.auth.length, 0);
  assert.deepEqual(await service.filterTools("chat-a", tools), [tools[0], tools[2]]);
  await service.assertToolAccess("chat-a", tools[0].providerIdentifier);
  await service.dispatch("begin", { agentId: "agent-b" });
  await assert.rejects(service.assertToolAccess("agent-b", tools[0].providerIdentifier), /not enabled/);
  assert.deepEqual(await service.filterTools("general", tools), tools);
  const reopened = createAgentSetupService(options);
  assert.deepEqual(await reopened.filterTools("chat-a", tools), [tools[0], tools[2]]);
  await service.dispatch("setGrant", { agentId: "agent-a", serviceId: "google", connectionId: tools[0].providerIdentifier, enabled: false });
  await assert.rejects(reopened.assertToolAccess("chat-a", tools[0].providerIdentifier), /not enabled/);
  assert.deepEqual(current.changed.at(-1), { agentId: "agent-a", account: "alice" });
});

test("account changes, disconnected accounts, and invented grants do not adopt access", async () => {
  const { service, current, options } = await fixture();
  await service.dispatch("connect", { agentId: "agent-a", serviceId: "google" });
  await assert.rejects(service.dispatch("setGrant", { agentId: "agent-a", serviceId: "google", connectionId: "praxa:gmail:foreign", enabled: true }), /Reconnect/);
  current.connections = [{ ...google, status: "EXPIRED" }];
  await assert.rejects(service.dispatch("setGrant", { agentId: "agent-a", serviceId: "google", connectionId: tools[0].providerIdentifier, enabled: true }), /Reconnect/);
  current.account = "bob";
  assert.equal((await service.dispatch("read", { agentId: "agent-a" })).phase, "not-started");
  await service.dispatch("begin", { agentId: "agent-a" });
  await assert.rejects(service.assertToolAccess("agent-a", tools[0].providerIdentifier), /not enabled/);
  const racing = createAgentSetupService({ ...options, connectors: { ...options.connectors, getAccountInventory: async () => { current.account = "changed"; return { catalog: [], connections: [] }; } } });
  await assert.rejects(racing.dispatch("read", { agentId: "agent-a" }), /account changed/);
});

test("OAuth opening never creates a grant and preserves resumable setup step", async () => {
  const { service, current } = await fixture();
  current.connections = [];
  const state = await service.dispatch("connect", { agentId: "agent-a", serviceId: "google" });
  assert.equal(current.auth[0].serverId, "praxa:gmail");
  assert.deepEqual(current.opened, ["https://accounts.google.com/auth"]);
  assert.equal(state.services.find(row => row.id === "google").connections.length, 0);
  await assert.rejects(service.assertToolAccess("agent-a", tools[0].providerIdentifier), /not enabled/);
  await service.dispatch("setStep", { agentId: "agent-a", step: "data" });
  assert.equal((await service.dispatch("read", { agentId: "chat-a" })).step, "data");
  assert.equal((await service.dispatch("finish", { agentId: "agent-a" })).phase, "complete");
});

test("Link stays separate from Stripe merchant tools and browser grants require explicit owned-session confirmation", async () => {
  const { service, current } = await fixture();
  const started = await service.dispatch("connect", { agentId: "agent-a", serviceId: "link" });
  assert.equal(current.auth.length, 0);
  assert.equal(started.browserSignIn.serviceId, "link");
  assert.equal(started.services.find(row => row.id === "link").connections.length, 0);
  await assert.rejects(service.assertBrowserAccess("agent-a", "https://app.link.com/"), /Enable/);
  await assert.rejects(service.dispatch("confirmBrowserSignIn", { agentId: "agent-a", serviceId: "x" }), /Start this account/);
  const confirmed = await service.dispatch("confirmBrowserSignIn", { agentId: "agent-a", serviceId: "link" });
  const link = confirmed.services.find(row => row.id === "link").connections[0];
  assert.equal(link.confirmation, "user");
  assert.equal(link.connected, true);
  assert.equal(link.enabled, true);
  assert.equal(current.browserConfirmed[0].sessionId, "session-link");
  await service.assertBrowserAccess("chat-a", "https://app.link.com/");
  await service.dispatch("begin", { agentId: "agent-b" });
  await assert.rejects(service.assertBrowserAccess("agent-b", "https://app.link.com/"), /Enable/);
  await service.dispatch("setGrant", { agentId: "agent-b", serviceId: "link", connectionId: link.id, enabled: true });
  await service.assertBrowserAccess("agent-b", "https://app.link.com/");
  assert.equal(current.browserStarted.length, 1, "reusing a browser session requires no second sign-in");
  await service.dispatch("setGrant", { agentId: "agent-a", serviceId: "link", connectionId: link.id, enabled: false });
  await assert.rejects(service.assertBrowserAccess("chat-a", "https://app.link.com/"), /Enable/);
  await service.assertBrowserAccess("agent-a", "https://example.org/");
  await service.dispatch("connect", { agentId: "agent-a", serviceId: "x" });
  await service.dispatch("cancelBrowserSignIn", { agentId: "agent-a" });
  assert.equal(current.cancelled, 1);
  await assert.rejects(service.dispatch("confirmBrowserSignIn", { agentId: "agent-a", serviceId: "x" }), /Start this account/);
});

test("broken persisted grant state fails closed instead of reverting to legacy all-access", async () => {
  const { service, dataDir } = await fixture();
  await service.dispatch("begin", { agentId: "agent-a" });
  const [filename] = await readdir(path.join(dataDir, "agent-setup"));
  const fullpath = path.join(dataDir, "agent-setup", filename);
  const saved = JSON.parse(await readFile(fullpath, "utf8"));
  assert.equal(JSON.stringify(saved).includes("password"), false);
  const { writeFile } = await import("node:fs/promises");
  await writeFile(fullpath, "{broken");
  await assert.rejects(service.filterTools("agent-a", tools));
  await assert.rejects(service.assertToolAccess("agent-a", tools[0].providerIdentifier));
});

 test("explicit new agents deny connected accounts before onboarding begins", async () => {
  const { service } = await fixture();
  assert.equal((await service.dispatch("read", { agentId: "agent-new" })).phase, "not-started");
  assert.deepEqual(await service.filterTools("agent-new", tools), [tools[2]]);
  await assert.rejects(service.assertToolAccess("agent-new", tools[0].providerIdentifier), /not enabled/);
  await assert.rejects(service.assertBrowserAccess("agent-new", "https://app.link.com/"), /Enable/);
  assert.deepEqual(await service.filterTools("agent-a", tools), tools);
});
