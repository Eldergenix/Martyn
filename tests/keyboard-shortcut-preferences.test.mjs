import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-keyboard-shortcuts-"));
await build({ stdin: { contents: `export * from "./frontend/src/recovered/features/settings/overlay/keyboard-shortcut-preferences.ts"; export * from "./frontend/src/recovered/features/window-chrome/global-keyboard-shortcuts.ts"; export * from "./source/electron-main/keyboard-shortcut-capture.ts"; export * from "./source/electron-main/host-window-chords.ts";`, resolveDir: process.cwd() }, outfile: path.join(directory, "shortcuts.mjs"), bundle: true, format: "esm", platform: "node" });
const shortcuts = await import(pathToFileURL(path.join(directory, "shortcuts.mjs")).href);
test.after(() => rm(directory, { recursive: true, force: true }));
const event = (key, extra = {}) => ({ key, defaultPrevented: false, altKey: false, shiftKey: false, metaKey: false, ctrlKey: false, preventDefault() { this.defaultPrevented = true; }, ...extra });

test("effective shortcuts dispatch immediately with platform modifiers, disabled bindings, and IME protection", () => {
  let runs = 0;
  const actions = [{ id: "sand.commandPalette", label: "Jump to", hotkey: "mod+k", isEnabledInContentEditable: true, run: () => { runs += 1; } }];
  const changed = shortcuts.applyKeyboardShortcutPreferences(actions, { "sand.commandPalette": "mod+shift+j" });
  assert.equal(shortcuts.resolveGlobalShortcutAction(event("k", { metaKey: true }), changed, true), null);
  assert.equal(shortcuts.resolveGlobalShortcutAction(event("J", { metaKey: true, shiftKey: true }), changed, true)?.id, "sand.commandPalette");
  assert.equal(shortcuts.resolveGlobalShortcutAction(event("J", { ctrlKey: true, shiftKey: true }), changed, true), null);
  assert.equal(shortcuts.resolveGlobalShortcutAction(event("J", { ctrlKey: true, shiftKey: true }), changed, false)?.id, "sand.commandPalette");
  assert.equal(shortcuts.resolveGlobalShortcutAction(event("J", { metaKey: true, shiftKey: true, isComposing: true }), changed, true), null);
  assert.equal(shortcuts.resolveGlobalShortcutAction(event("J", { metaKey: true, shiftKey: true, ctrlKey: true }), changed, true), null);
  assert.equal(shortcuts.recordedKeyboardShortcut(event("˚", { code: "KeyK", metaKey: true, altKey: true }), true), "mod+alt+k");
  assert.equal(shortcuts.recordedKeyboardShortcut(event("a"), true), null);
  assert.equal(shortcuts.recordedKeyboardShortcut(event("a", { altKey: true }), true), null);
  let listener;
  const target = { addEventListener: (_type, value) => { listener = value; }, removeEventListener: () => { listener = null; } };
  const controller = shortcuts.createGlobalKeyboardShortcutController(changed);
  const unsubscribe = controller.subscribe(target);
  listener(event("J", { [shortcuts.isMacShortcutPlatform() ? "metaKey" : "ctrlKey"]: true, shiftKey: true }));
  assert.equal(runs, 1);
  controller.setActions(shortcuts.applyKeyboardShortcutPreferences(actions, { "sand.commandPalette": null }));
  listener(event("k", { [shortcuts.isMacShortcutPlatform() ? "metaKey" : "ctrlKey"]: true }));
  assert.equal(runs, 1);
  unsubscribe();
  assert.equal(listener, null);
});

test("assignment rejects live conflicts, default aliases, native controls, and composer/edit shortcuts", () => {
  const conflict = (hotkey, preferences = {}) => shortcuts.keyboardShortcutConflict("sand.commandPalette", hotkey, preferences);
  assert.match(conflict("mod+l"), /Focus prompt/);
  assert.match(conflict("mod+n"), /New Bot/);
  for (const chord of ["mod+enter", "mod+c", "mod+shift+v", "mod+r", "mod+q", "mod+equal", "mod+alt+i", "mod+shift+i", "mod+tab"]) assert.match(conflict(chord), /reserved/);
  assert.ok(conflict("a"));
  assert.equal(conflict("mod+n", { "sand.newAgent": null }), null);
  assert.equal(conflict("mod+shift+j"), null);
  assert.equal(shortcuts.keyboardShortcutConflict("sand.newAgent", undefined, { "sand.newAgent": null, "sand.commandPalette": "mod+n" })?.includes("Jump to"), true);
});

test("bindings persist, restore on restart, reset, and retain last working state after a failed write", async () => {
  let stored = null;
  let reject = false;
  const persistence = { read: async key => { assert.equal(key, "sand.settings.keyboard-shortcuts.v1"); return stored; }, write: async (key, value) => { assert.equal(key, "sand.settings.keyboard-shortcuts.v1"); if (reject) throw new Error("Disk unavailable"); stored = value; } };
  await shortcuts.initializeKeyboardShortcutPreferences(persistence);
  assert.equal(await shortcuts.saveKeyboardShortcutPreference(persistence, "sand.commandPalette", "mod+shift+j"), true);
  assert.deepEqual(shortcuts.parseKeyboardShortcutPreferences(stored), { "sand.commandPalette": "mod+shift+j" });
  await shortcuts.initializeKeyboardShortcutPreferences(persistence, true);
  assert.equal(await shortcuts.saveKeyboardShortcutPreference(persistence, "sand.newAgent", "mod+shift+j"), false);
  reject = true;
  assert.equal(await shortcuts.saveKeyboardShortcutPreference(persistence, "sand.commandPalette", null), false);
  reject = false;
  assert.equal(await shortcuts.saveKeyboardShortcutPreference(persistence, "sand.newAgent", "mod+shift+j"), false);
  assert.equal(await shortcuts.saveKeyboardShortcutPreference(persistence, "sand.commandPalette", undefined), true);
  assert.deepEqual(shortcuts.parseKeyboardShortcutPreferences(stored), {});
  await shortcuts.saveKeyboardShortcutPreference(persistence, "sand.newAgent", null);
  assert.equal(await shortcuts.resetKeyboardShortcutPreferences(persistence), true);
  assert.deepEqual(shortcuts.parseKeyboardShortcutPreferences(stored), {});
  assert.deepEqual(shortcuts.parseKeyboardShortcutPreferences("broken"), {});
  assert.deepEqual(shortcuts.parseKeyboardShortcutPreferences(JSON.stringify({ schemaVersion: 1, overrides: { unknown: "mod+j", "sand.commandPalette": "mod+q", "sand.openSettings": "mod+n" } })), { "sand.openSettings": null });
});

test("recording bypasses native host chords and menu accelerators, then restores native behavior", () => {
  let handler;
  let reloads = 0;
  let ignored = false;
  const contents = { isDestroyed: () => false, setIgnoreMenuShortcuts: value => { ignored = value; }, getZoomFactor: () => 1, setZoomFactor() {}, reload: () => { reloads += 1; }, on: (_name, callback) => { handler = callback; } };
  const chords = shortcuts.createHostWindowChords({ getMainWindow: () => ({ webContents: contents }), emitZoomFactorChanged() {}, quitApp() {}, canUseDevTools: () => false, shouldCloseOpenDevTools: () => false, platform: "darwin" });
  chords.attachChordForwarding(contents);
  let prevented = false;
  const nativeEvent = { preventDefault: () => { prevented = true; } };
  const input = { type: "keyDown", key: "r", meta: true };
  shortcuts.setKeyboardShortcutCapture(contents, true);
  handler(nativeEvent, input);
  assert.equal(ignored, true);
  assert.equal(prevented, false);
  assert.equal(reloads, 0);
  assert.equal(chords.routeHostInput(input), false);
  shortcuts.setKeyboardShortcutCapture(contents, false);
  handler(nativeEvent, input);
  assert.equal(ignored, false);
  assert.equal(prevented, true);
  assert.equal(reloads, 1);
});
