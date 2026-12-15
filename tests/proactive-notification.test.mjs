import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = await mkdtemp(path.join(os.tmpdir(), "grok-proactive-notification-"));
test.after(() => rm(temporary, { recursive: true, force: true }));
await build({
  entryPoints: {
    controller: path.join(root, "source/electron-main/notifications/routed-automation-notification.ts"),
    manager: path.join(root, "source/electron-main/notifications/os-notification-manager.ts"),
  },
  outdir: temporary, bundle: true, format: "esm", platform: "node", target: "node22", outExtension: { ".js": ".mjs" },
});
const { createRoutedAutomationNotificationController } = await import(pathToFileURL(path.join(temporary, "controller.mjs")));
const { SandOsNotificationManager } = await import(pathToFileURL(path.join(temporary, "manager.mjs")));

const agent = { id: "agent", name: "Inbox bot", isRunning: false, notifyOnUpdatesEnabled: true, lastMessageId: "old-message" };
const request = { agentId: "agent", runId: "run-1", messageId: "reply-1", automationName: "Inbox follow-up", summary: "A new meeting invitation needs a reply." };

function fixture(overrides = {}) {
  const state = { account: { kind: "logged-in", authId: "account-1" }, agent: { ...agent }, focused: false, now: 10_000 };
  const notifications = [], navigations = [], windowActions = [];
  const manager = new SandOsNotificationManager({
    getWindow: () => ({
      isFocused: () => state.focused, isMinimized: () => true,
      restore: () => windowActions.push("restore"), show: () => windowActions.push("show"), focus: () => windowActions.push("focus"),
    }),
    isSupported: () => true,
    createNotification: (options) => {
      const events = new Map();
      const notification = { options, shown: false, closed: false,
        on: (event, listener) => events.set(event, listener), once: (event, listener) => events.set(event, listener),
        show: () => { notification.shown = true; },
        close: () => { notification.closed = true; events.get("close")?.(); },
        click: () => events.get("click")?.(),
      };
      notifications.push(notification);
      return notification;
    },
    openAgent: (id) => navigations.push(id), now: () => state.now,
  });
  manager.seedBaseline([state.agent]);
  const controller = createRoutedAutomationNotificationController({
    getAccount: async () => state.account,
    getAgent: async () => state.agent,
    notify: (event) => manager.onRoutedAutomationResponse(event),
    ...overrides,
  });
  return { state, manager, controller, notifications, navigations, windowActions };
}

test("a persisted routine reply uses the real agent setting and native notification navigation", async () => {
  const f = fixture();
  assert.deepEqual(await f.controller.notifyRoutedAutomationResponse({ ...request, agentName: "Spoofed name" }), { notified: true });
  assert.equal(f.notifications.length, 1);
  assert.equal(f.notifications[0].shown, true);
  assert.deepEqual(f.notifications[0].options, { title: "Inbox bot", body: "Inbox follow-up: A new meeting invitation needs a reply.", silent: true, urgency: "normal" });
  f.notifications[0].click();
  assert.deepEqual(f.windowActions, ["restore", "show", "focus"]);
  assert.deepEqual(f.navigations, ["agent"]);
  f.manager.reset();
  assert.equal(f.notifications[0].closed, true);
  f.notifications[0].click();
  assert.deepEqual(f.navigations, ["agent"], "closed notifications cannot reopen an agent from the previous account");
});

test("account plus run dedupe covers concurrent deliveries and manager dedupe shares normal message state", async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const f = fixture({ getAgent: async () => { await pending; return agent; } });
  const first = f.controller.notifyRoutedAutomationResponse(request);
  await Promise.resolve();
  assert.deepEqual(await f.controller.notifyRoutedAutomationResponse(request), { notified: false });
  release();
  assert.deepEqual(await first, { notified: true });
  assert.deepEqual(await f.controller.notifyRoutedAutomationResponse({ ...request, runId: "run-2" }), { notified: false }, "the same persisted message cannot be notified by another run");
  f.manager.handleAgentUpsertedEvent({ agent: { ...agent, isRunning: true } });
  f.manager.handleAgentUpsertedEvent({ agent: { ...agent, lastMessageId: request.messageId, lastMessagePreview: request.summary } });
  assert.equal(f.notifications.length, 1, "the later normal roster completion cannot duplicate the local reply");
  assert.deepEqual(await f.controller.notifyRoutedAutomationResponse({ ...request, runId: "run-3", messageId: "reply-3" }), { notified: false }, "existing peragent throttling applies");
  f.state.now += 5_000;
  assert.deepEqual(await f.controller.notifyRoutedAutomationResponse({ ...request, runId: "run-4", messageId: "reply-4" }), { notified: true });
  assert.equal(f.notifications.length, 2);
});

test("focused windows and live disabled or hidden agent preferences stay quiet", async () => {
  const f = fixture();
  f.state.focused = true;
  assert.deepEqual(await f.controller.notifyRoutedAutomationResponse(request), { notified: false });
  f.state.focused = false;
  f.state.agent.notifyOnUpdatesEnabled = false;
  assert.deepEqual(await f.controller.notifyRoutedAutomationResponse({ ...request, runId: "disabled", messageId: "disabled" }), { notified: false });
  f.state.agent.notifyOnUpdatesEnabled = true;
  f.state.agent.isHiddenFromSidebar = true;
  assert.deepEqual(await f.controller.notifyRoutedAutomationResponse({ ...request, runId: "hidden", messageId: "hidden" }), { notified: false });
  f.state.agent.isHiddenFromSidebar = false;
  assert.deepEqual(await f.controller.notifyRoutedAutomationResponse({ ...request, runId: "visible", messageId: "visible" }), { notified: true });
  assert.equal(f.notifications.length, 1);
});

test("account departure or coordinator reset fences a pending roster read", async () => {
  for (const mode of ["account", "reset", "dispose"]) {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const f = fixture({ getAgent: async () => { await pending; return agent; } });
    const work = f.controller.notifyRoutedAutomationResponse(request);
    await Promise.resolve();
    if (mode === "account") f.state.account = { kind: "logged-in", authId: "account-2" };
    else f.controller[mode]();
    release();
    assert.deepEqual(await work, { notified: false });
    assert.equal(f.notifications.length, 0, mode);
  }
});

test("signed out or deleted agents do not create a notification", async () => {
  const signedOut = fixture();
  signedOut.state.account = { kind: "logged-out" };
  assert.deepEqual(await signedOut.controller.notifyRoutedAutomationResponse(request), { notified: false });
  const deleted = fixture({ getAgent: async () => undefined });
  assert.deepEqual(await deleted.controller.notifyRoutedAutomationResponse(request), { notified: false });
  assert.equal(signedOut.notifications.length + deleted.notifications.length, 0);
});

test("invalid or unbounded inputs are rejected before reading the account", async () => {
  let reads = 0;
  const f = fixture({ getAccount: async () => { reads += 1; return { kind: "logged-in", authId: "account" }; } });
  for (const invalid of [null, [], { ...request, runId: "" }, { ...request, messageId: "bad\0id" }, { ...request, agentId: "x".repeat(201) }, { ...request, summary: "x".repeat(8_001) }, { ...request, summary: "\n\t" }]) {
    await assert.rejects(f.controller.notifyRoutedAutomationResponse(invalid), /Invalid routine notification/);
  }
  assert.equal(reads, 0);
  assert.equal(f.notifications.length, 0);
});
