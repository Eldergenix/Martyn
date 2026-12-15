import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-desktop-preferences-"));
test.after(() => rm(temporary, { recursive: true, force: true }));
await build({
  entryPoints: {
    controller: path.join(root, "source/electron-main/prefs/desktop-preferences-controller.ts"),
    ipc: path.join(root, "source/electron-main/prefs/desktop-preferences-ipc.ts"),
    store: path.join(root, "source/shared/node/settings/sand-settings-store.ts"),
    manager: path.join(root, "source/electron-main/notifications/os-notification-manager.ts"),
  },
  outdir: temporary, bundle: true, format: "esm", platform: "node", target: "node22", outExtension: { ".js": ".mjs" },
});
const { DesktopPreferencesController } = await import(pathToFileURL(path.join(temporary, "controller.mjs")));
const { registerDesktopPreferencesIpc } = await import(pathToFileURL(path.join(temporary, "ipc.mjs")));
const { SandSettingsStore } = await import(pathToFileURL(path.join(temporary, "store.mjs")));
const { SandOsNotificationManager } = await import(pathToFileURL(path.join(temporary, "manager.mjs")));

function fixture(name, options = {}) {
  const store = new SandSettingsStore(path.join(temporary, name, "settings.json"));
  const native = { login: false, rejectLogin: false, blockers: new Set(), starts: 0 };
  const controller = new DesktopPreferencesController(store, {
    platform: "darwin",
    app: { isPackaged: options.packaged !== false, getLoginItemSettings: () => ({ openAtLogin: native.login }), setLoginItemSettings: ({ openAtLogin }) => { if (!native.rejectLogin) native.login = openAtLogin; } },
    powerSaveBlocker: { start: () => { const id = ++native.starts; native.blockers.add(id); return id; }, stop: id => native.blockers.delete(id), isStarted: id => native.blockers.has(id) },
    notificationsSupported: () => true,
  });
  return { store, native, controller };
}

test("login preference reflects operating system state and failed native changes do not persist", () => {
  const f = fixture("login");
  assert.equal(f.controller.update({ launchAtLogin: true }).preferences.launchAtLogin, true);
  assert.equal(new SandSettingsStore(f.store.settingsPath).getDesktopPreferences().launchAtLogin, true);
  f.native.login = false;
  assert.equal(f.controller.getState().preferences.launchAtLogin, false, "an OS-level change takes precedence");
  f.native.rejectLogin = true;
  assert.throws(() => f.controller.update({ launchAtLogin: true }), /operating system/);
  assert.equal(f.store.getDesktopPreferences().launchAtLogin, false);
  assert.throws(() => fixture("preview", { packaged: false }).controller.update({ launchAtLogin: true }), /installed/);
});

test("sleep protection lasts only for running work and stops on input, completion, disabling or account reset", () => {
  const f = fixture("sleep");
  f.controller.update({ preventSleepWhileRunning: true });
  assert.equal(f.native.blockers.size, 0);
  f.controller.seedRoster([{ id: "a", isRunning: true }, { id: "b", isRunning: false }]);
  assert.equal(f.controller.getState().runtime.sleepPrevented, true);
  f.controller.handleAgentUpsertedEvent({ agent: { id: "a", isRunning: true, awaitingUserResponse: { reason: "approve" } } });
  assert.equal(f.native.blockers.size, 0);
  f.controller.handleAgentUpsertedEvent({ agent: { id: "b", isRunning: true } });
  f.controller.update({ preventSleepWhileRunning: false });
  assert.equal(f.native.blockers.size, 0);
  f.controller.update({ preventSleepWhileRunning: true });
  f.controller.handleAgentsEvent({ agents: [{ id: "a", isRunning: false }, { id: "b", isRunning: false }] });
  assert.equal(f.native.blockers.size, 0);
  f.controller.handleAgentUpsertedEvent({ agent: { id: "a", isRunning: true } });
  f.controller.resetActivity();
  assert.equal(f.native.blockers.size, 0);
  f.controller.dispose();
});

test("preference IPC rejects untrusted frames and malformed patches without changing persisted values", () => {
  const f = fixture("ipc");
  const handlers = new Map();
  const contents = { mainFrame: {}, isDestroyed: () => false, send() {} };
  const registration = registerDesktopPreferencesIpc({ getTrustedContents: () => contents, settings: { settingsStore: f.store, desktopPreferences: f.controller } }, { handle: (name, listener) => handlers.set(name, listener) });
  const update = handlers.get("praxa:desktop-preferences:update");
  assert.throws(() => update({ sender: contents, senderFrame: {} }, { notificationSound: true }), /only accessible/);
  const trusted = { sender: contents, senderFrame: contents.mainFrame };
  const mainFrame = contents.mainFrame;
  delete contents.mainFrame;
  assert.throws(() => update({ sender: contents }, { notificationSound: true }), /only accessible/);
  contents.mainFrame = mainFrame;
  for (const bad of [null, [], { notificationSound: "yes" }, { command: "anything" }]) assert.throws(() => update(trusted, bad), /preference/i);
  assert.equal(f.store.getDesktopPreferences().notificationSound, false);
  assert.equal(update(trusted, { notificationSound: true }).preferences.notificationSound, true);
  registration.dispose();
});

test("completion and attention toggles are independent and never override a muted agent", () => {
  const notifications = [];
  let preferences = { notifyOnCompletion: false, notifyOnAttention: true, notificationSound: false };
  const manager = new SandOsNotificationManager({
    getWindow: () => ({ isFocused: () => false }), isSupported: () => true, openAgent() {},
    getPreferences: () => preferences,
    createNotification: options => ({ on() {}, once() {}, close() {}, show: () => notifications.push(options) }),
  });
  const agent = { id: "a", name: "Agent", isRunning: true, notifyOnUpdatesEnabled: true, lastMessageId: "old" };
  manager.seedBaseline([agent]);
  manager.handleAgentUpsertedEvent({ agent: { ...agent, isRunning: false, lastMessageId: "reply" } });
  assert.equal(notifications.length, 0);
  manager.handleAgentUpsertedEvent({ agent: { ...agent, awaitingUserResponse: { reason: "Approval needed" } } });
  assert.equal(notifications[0].silent, true);
  preferences = { notifyOnCompletion: true, notifyOnAttention: false, notificationSound: true };
  const muted = { ...agent, id: "muted", notifyOnUpdatesEnabled: false };
  manager.seedBaseline([muted]);
  manager.handleAgentUpsertedEvent({ agent: { ...muted, isRunning: false, lastMessageId: "muted-reply" } });
  assert.equal(notifications.length, 1);
  const other = { ...agent, id: "other" };
  manager.seedBaseline([other]);
  manager.handleAgentUpsertedEvent({ agent: { ...other, isRunning: false, lastMessageId: "other-reply" } });
  assert.equal(notifications[1].silent, false);
});
