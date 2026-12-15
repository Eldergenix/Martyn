import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = await mkdtemp(path.join(os.tmpdir(), "grok-local-desktop-test-"));
const output = path.join(temporary, "local-desktop-computer.mjs");
await build({
  entryPoints: [path.join(repoRoot, "source/electron-main/computer/local-desktop-computer.ts")],
  outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", external: ["electron"],
});
const { createLocalDesktopComputer } = await import(pathToFileURL(output).href);
test.after(() => rm(temporary, { recursive: true, force: true }));

function pngHeader(width, height) {
  const data = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(data);
  data.writeUInt32BE(13, 8);
  data.write("IHDR", 12);
  data.writeUInt32BE(width, 16);
  data.writeUInt32BE(height, 20);
  return data;
}
function fixture(overrides = {}) {
  const state = {
    display: { id: 37, bounds: { x: -1920, y: 30, width: 1920, height: 1080 }, scaleFactor: 2, rotation: 0 },
    permission: "granted", accessibility: true, inputs: [], captures: [], prompts: [], waits: [],
    imageWidth: 960, imageHeight: 540,
    frontmostPID: 99, focusQueries: 0, focusRestores: [],
    windowsFocus: { pid: 99, windowHandle: "123456", processStartedAt: "638949120000000000", sessionId: 1 },
    nativeBounds: { x: -3840, y: 60, width: 3840, height: 2160 },
  };
  const electron = {
    app: { whenReady: async () => undefined, getPath: () => "/unused-test-user-data" },
    screen: {
      getPrimaryDisplay: () => state.display, getAllDisplays: () => [state.display],
      dipToScreenRect: () => state.nativeBounds,
    },
    systemPreferences: {
      getMediaAccessStatus: () => state.permission,
      isTrustedAccessibilityClient: prompt => { state.prompts.push(prompt); return state.accessibility; },
    },
    desktopCapturer: {
      async getSources(options) {
        state.captures.push(options);
        return [{ display_id: String(state.display.id), thumbnail: { isEmpty: () => false, toPNG: () => pngHeader(state.imageWidth, state.imageHeight) } }];
      },
    },
  };
  const rawBackend = createLocalDesktopComputer({ dependencies: {
    platform: "darwin", electron,
    executeInput: async (request, signal) => { signal?.throwIfAborted(); state.inputs.push(request); },
    wait: async milliseconds => { state.waits.push(milliseconds); },
    getFrontmostApp: async () => { state.focusQueries += 1; return overrides.platform === "win32" ? state.windowsFocus : state.frontmostPID; },
    restoreFrontmostApp: async identity => {
      state.focusRestores.push(identity);
      if (overrides.platform === "win32") state.windowsFocus = identity;
      else state.frontmostPID = identity;
    },
    ...overrides,
  } });
  const backend = { ...rawBackend, async execute(actions, signal) {
    await rawBackend.prepareApproval(actions, signal);
    return await rawBackend.execute(actions, signal);
  } };
  return { backend, rawBackend, state, electron };
}

test("desktop consent scope tracks the foreground app/window and native display geometry without capture or input", async () => {
  for (const platform of ["darwin", "win32"]) {
    const { rawBackend, state } = fixture({ platform });
    const actions = [{ type: "screenshot" }];
    const first = await rawBackend.prepareApproval(actions);
    assert.deepEqual(await rawBackend.prepareApproval(actions), first);
    if (platform === "win32") state.windowsFocus = { ...state.windowsFocus, windowHandle: "789" };
    else state.frontmostPID = 100;
    const changedApp = await rawBackend.prepareApproval(actions);
    assert.notEqual(changedApp.scopeId, first.scopeId);
    state.display = { ...state.display, rotation: 90 };
    const changedDisplay = await rawBackend.prepareApproval(actions);
    assert.notEqual(changedDisplay.scopeId, changedApp.scopeId);
    if (platform === "win32") {
      state.nativeBounds = { ...state.nativeBounds, x: 0 };
      assert.notEqual((await rawBackend.prepareApproval(actions)).scopeId, changedDisplay.scopeId);
    }
    assert.equal(state.captures.length, 0);
    assert.equal(state.inputs.length, 0);
  }
});

test("desktop actions map actual screenshot pixels to the selected display's global points", async () => {
  const { backend, state } = fixture();
  assert.equal(state.captures.length, 0, "construction is inert");
  assert.equal(state.focusQueries, 0);
  const screenshot = await backend.execute([{ type: "screenshot" }]);
  assert.deepEqual({ width: screenshot.width, height: screenshot.height, displayId: screenshot.displayId }, { width: 960, height: 540, displayId: "37" });
  assert.deepEqual(state.captures[0].thumbnailSize, { width: 2048, height: 1152 });
  const text = "Hello 👋; $(ignored) `literal`";
  const final = await backend.execute([
    { type: "click", x: 480, y: 270, button: "right", keys: ["SHIFT"] },
    { type: "double_click", x: 240, y: 135 },
    { type: "move", x: 0, y: 0 },
    { type: "drag", path: [{ x: 0, y: 0 }, { x: 959, y: 539 }], keys: ["ALT"] },
    { type: "scroll", x: 480, y: 270, scroll_x: -120, scroll_y: 240 },
    { type: "type", text }, { type: "keypress", keys: ["v", "META"] }, { type: "keypress", keys: [" "] }, { type: "wait" },
  ]);
  assert.deepEqual(state.inputs[0], {
    displayId: 37, bounds: state.display.bounds,
    action: { type: "click", x: -960, y: 570, button: 1, count: 1, modifiers: [{ code: 56, flag: 1 << 17 }] },
  });
  assert.deepEqual(state.inputs[1].action, { type: "click", x: -1440, y: 300, button: 0, count: 2 });
  assert.deepEqual(state.inputs[2].action, { type: "move", x: -1920, y: 30 });
  assert.deepEqual(state.inputs[3].action.path, [{ x: -1920, y: 30 }, { x: -2, y: 1108 }]);
  assert.deepEqual(state.inputs[4].action, { type: "scroll", x: -960, y: 570, scrollX: -240, scrollY: 480 });
  assert.deepEqual(state.inputs[5].action, { type: "type", text });
  assert.deepEqual(state.inputs[6].action, { type: "keypress", keys: [{ code: 55, flag: 1 << 20 }, { code: 9, flag: 0 }] });
  assert.deepEqual(state.inputs[7].action, { type: "keypress", keys: [{ code: 49, flag: 0 }] });
  assert.deepEqual(state.waits, [1000]);
  assert.equal(state.captures.length, 2, "one final screenshot follows the batch");
  assert.equal(final.imageUrl, screenshot.imageUrl);
});

test("a malformed batch executes nothing, and a failed input is never retried", async () => {
  let calls = 0;
  const { backend, state } = fixture({ executeInput: async () => { calls += 1; throw new Error("Native input failed"); } });
  await assert.rejects(backend.execute([{ type: "move", x: 1, y: 1 }]), /approved desktop screenshot/);
  await backend.execute([]);
  await assert.rejects(backend.execute([
    { type: "click", x: 10, y: 10, button: "left" },
    { type: "keypress", keys: ["NO_SUCH_KEY"] },
  ]), /Unsupported macOS desktop key/);
  await assert.rejects(backend.execute([
    { type: "click", x: 10, y: 10, button: "left" },
    { type: "move", x: 960, y: 10 },
  ]), /outside the last desktop screenshot/);
  state.imageWidth = 240;
  state.imageHeight = 135;
  await backend.execute([{ type: "screenshot" }]);
  await assert.rejects(backend.execute([
    { type: "click", x: 10, y: 10, button: "left" },
    { type: "scroll", x: 10, y: 10, scroll_x: 0, scroll_y: 4096 },
  ]), /native input limit/);
  assert.equal(calls, 0);
  await backend.execute([{ type: "screenshot" }]);
  await assert.rejects(backend.execute([{ type: "click", x: 10, y: 10, button: "left" }]), /Native input failed/);
  assert.equal(calls, 1);
  await assert.rejects(backend.execute([{ type: "move", x: 10, y: 10 }]), /approved desktop screenshot/);
  assert.equal(calls, 1);
  assert.equal(state.captures.length, 3);
});

test("changed displays and absent OS permissions fail before physical input", async () => {
  const { backend, state } = fixture();
  state.permission = "denied";
  await assert.rejects(backend.execute([{ type: "screenshot" }]), /Screen Recording permission/);
  assert.equal(state.captures.length, 0);
  state.permission = "not-determined";
  await assert.rejects(backend.execute([{ type: "screenshot" }]), /Screen Recording permission/);
  assert.equal(state.captures.length, 1, "the normal capture API may prompt for access");
  state.permission = "granted";
  await backend.execute([{ type: "screenshot" }]);
  state.accessibility = false;
  await assert.rejects(backend.execute([{ type: "move", x: 2, y: 3 }]), /Accessibility permission/);
  assert.deepEqual(state.prompts, [false, true]);
  state.accessibility = true;
  await backend.execute([{ type: "screenshot" }]);
  state.display = { ...state.display, scaleFactor: 1 };
  await assert.rejects(backend.execute([{ type: "move", x: 2, y: 3 }]), /geometry changed/);
  assert.equal(state.inputs.length, 0);
});

test("cancellation performs no new capture and concurrent input is rejected until cleanup settles", async () => {
  let release;
  let started;
  const entered = new Promise(resolve => { started = resolve; });
  const cleanup = new Promise(resolve => { release = resolve; });
  const { backend, state } = fixture({ executeInput: async (request, signal) => {
    state.inputs.push(request);
    started();
    await cleanup;
    signal?.throwIfAborted();
  } });
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(backend.execute([{ type: "screenshot" }], aborted.signal));
  assert.equal(state.captures.length, 0);
  await backend.execute([{ type: "screenshot" }]);
  const controller = new AbortController();
  const active = backend.execute([{ type: "move", x: 1, y: 1 }], controller.signal);
  await entered;
  controller.abort();
  await assert.rejects(backend.execute([{ type: "screenshot" }]), /already executing/);
  assert.equal(state.inputs.length, 1);
  release();
  await assert.rejects(active);
  assert.equal(state.captures.length, 1);
  await assert.rejects(backend.execute([{ type: "move", x: 1, y: 1 }]), /approved desktop screenshot/);
  await backend.execute([{ type: "screenshot" }]);
});

test("approval preparation only reads app identity and approved execution restores that exact app", async () => {
  const { backend, rawBackend, state } = fixture();
  const screenshot = [{ type: "screenshot" }];
  await rawBackend.prepareApproval(screenshot);
  assert.equal(state.focusQueries, 1);
  assert.equal(state.captures.length, 0);
  assert.equal(state.focusRestores.length, 0);
  assert.equal(state.prompts.length, 0);
  state.frontmostPID = 500; // The approval dialog came to the front.
  await rawBackend.execute(screenshot);
  assert.equal(state.frontmostPID, 99);
  assert.deepEqual(state.focusRestores, [99]);
  const action = [{ type: "move", x: 1, y: 1 }];
  await rawBackend.prepareApproval(action);
  state.frontmostPID = 500;
  await rawBackend.execute(action);
  assert.equal(state.inputs.length, 1);
  assert.equal(state.frontmostPID, 99);
  state.frontmostPID = 200; // A user switch before approval is a stale screenshot.
  await assert.rejects(rawBackend.prepareApproval(action), /frontmost desktop app changed/);
  assert.equal(state.inputs.length, 1);
  await backend.execute(screenshot);
  await rawBackend.prepareApproval(action);
  await assert.rejects(rawBackend.execute([{ type: "move", x: 2, y: 2 }]), /these exact desktop actions/);
  assert.equal(state.inputs.length, 1);
});

test("Windows uses physical display pixels and Windows virtual keys without macOS permission APIs", async () => {
  const { backend, rawBackend, state, electron } = fixture({ platform: "win32" });
  electron.systemPreferences.getMediaAccessStatus = () => { throw new Error("Windows must not call the macOS screen permission API"); };
  electron.systemPreferences.isTrustedAccessibilityClient = () => { throw new Error("Windows must not call the macOS accessibility API"); };
  await rawBackend.prepareApproval([{ type: "screenshot" }]);
  const originalFocus = { ...state.windowsFocus };
  assert.equal(state.captures.length, 0);
  state.windowsFocus = { pid: 500, windowHandle: "9000", processStartedAt: "638949120000000002", sessionId: 1 };
  const first = await rawBackend.execute([{ type: "screenshot" }]);
  assert.deepEqual(state.windowsFocus, originalFocus, "restore the approved window after the dialog stole focus");
  const literal = "Hello 👋; $(literal) `text`";
  await backend.execute([
    { type: "click", x: 480, y: 270, button: "back", keys: ["CTRL"] },
    { type: "double_click", x: 240, y: 135, keys: ["SHIFT"] },
    { type: "move", x: 0, y: 0 },
    { type: "drag", path: [{ x: 0, y: 0 }, { x: 959, y: 539 }], keys: ["ALT"] },
    { type: "scroll", x: 480, y: 270, scroll_x: -120, scroll_y: 240 },
    { type: "type", text: literal },
    { type: "keypress", keys: ["v", "CTRL"] }, { type: "keypress", keys: ["META", "d"] },
    { type: "keypress", keys: ["!"] }, { type: "keypress", keys: ["ARROW_LEFT"] },
    { type: "keypress", keys: ["F24"] }, { type: "wait" },
  ]);
  assert.deepEqual(state.inputs[0], {
    displayId: 37, bounds: state.nativeBounds, focus: originalFocus,
    action: { type: "click", x: -1920, y: 1140, button: 3, count: 1, modifiers: [{ code: 0x11, flag: 0 }] },
  });
  assert.deepEqual(state.inputs[1].action, { type: "click", x: -2880, y: 600, button: 0, count: 2, modifiers: [{ code: 0x10, flag: 0 }] });
  assert.deepEqual(state.inputs[2].action, { type: "move", x: -3840, y: 60 });
  assert.deepEqual(state.inputs[3].action.path, [{ x: -3840, y: 60 }, { x: -4, y: 2216 }]);
  assert.deepEqual(state.inputs[4].action, { type: "scroll", x: -1920, y: 1140, scrollX: -480, scrollY: 960 });
  assert.deepEqual(state.inputs[5].action, { type: "type", text: literal });
  assert.deepEqual(state.inputs[6].action.keys, [{ code: 0x11, flag: 0 }, { code: 0x56, flag: 0 }]);
  assert.deepEqual(state.inputs[7].action.keys, [{ code: 0x5b, flag: 0 }, { code: 0x44, flag: 0 }]);
  assert.deepEqual(state.inputs[8].action.keys, [{ code: 0x10, flag: 0 }, { code: 0x31, flag: 0 }]);
  assert.deepEqual(state.inputs[9].action.keys, [{ code: 0x25, flag: 0 }]);
  assert.deepEqual(state.inputs[10].action.keys, [{ code: 0x87, flag: 0 }]);
  assert.equal(first.width, 960);
  assert.equal(state.captures.length, 2);
  assert.deepEqual(state.waits, [1000]);
});

test("Windows rejects stale HWNDs, reused PIDs, missing physical geometry, and malformed complete batches", async () => {
  const { backend, rawBackend, state, electron } = fixture({ platform: "win32" });
  const screenshot = [{ type: "screenshot" }];
  const move = [{ type: "move", x: 1, y: 1 }];
  await backend.execute(screenshot);
  state.windowsFocus = { ...state.windowsFocus, windowHandle: "99999" };
  await assert.rejects(rawBackend.prepareApproval(move), /frontmost desktop app changed/);
  assert.equal(state.inputs.length, 0);
  await backend.execute(screenshot);
  state.windowsFocus = { ...state.windowsFocus, processStartedAt: "638949120000000099" };
  await assert.rejects(rawBackend.prepareApproval(move), /frontmost desktop app changed/);
  await backend.execute(screenshot);
  const batch = [{ type: "click", x: 1, y: 1, button: "left" }, { type: "keypress", keys: ["NO_SUCH_KEY"] }];
  await assert.rejects(rawBackend.prepareApproval(batch), /Unsupported Windows desktop key/);
  assert.equal(state.inputs.length, 0);
  state.nativeBounds = { ...state.nativeBounds, x: -2000 };
  await assert.rejects(backend.execute(move), /geometry changed/);
  assert.equal(state.inputs.length, 0);
  delete electron.screen.dipToScreenRect;
  await assert.rejects(backend.execute(screenshot), /physical display geometry/);
  const invalidIdentity = fixture({ platform: "win32", getFrontmostApp: async () => 99 });
  await assert.rejects(invalidIdentity.rawBackend.prepareApproval(screenshot), /foreground Windows desktop window/);
  assert.equal(invalidIdentity.state.captures.length, 0);
  const wideIdentifier = fixture({ platform: "win32" });
  wideIdentifier.state.display = { ...wideIdentifier.state.display, id: 2 ** 40 };
  const wideScreenshot = await wideIdentifier.backend.execute(screenshot);
  assert.equal(wideScreenshot.displayId, String(2 ** 40), "Windows display IDs are not truncated to macOS CGDirectDisplayID width");
});

test("Windows does not send another physical action after focus moves within an approved batch", async () => {
  const { backend, state } = fixture({ platform: "win32", executeInput: async request => {
    state.inputs.push(request);
    state.windowsFocus = { ...state.windowsFocus, windowHandle: "77777" };
  } });
  await backend.execute([{ type: "screenshot" }]);
  await assert.rejects(backend.execute([
    { type: "click", x: 1, y: 1, button: "left" },
    { type: "type", text: "Should not reach the different window" },
  ]), /focus changed/);
  assert.equal(state.inputs.length, 1);
  await assert.rejects(backend.execute([{ type: "move", x: 1, y: 1 }]), /approved desktop screenshot/);
});

test("Windows cancellation waits for held-input cleanup and an unavailable interactive desktop never captures", async () => {
  let started, release;
  const entered = new Promise(resolve => { started = resolve; });
  const cleanup = new Promise(resolve => { release = resolve; });
  const { backend, state } = fixture({ platform: "win32", executeInput: async (request, signal) => {
    state.inputs.push(request); started(); await cleanup; signal?.throwIfAborted();
  } });
  await backend.execute([{ type: "screenshot" }]);
  const controller = new AbortController();
  const active = backend.execute([{ type: "drag", path: [{ x: 1, y: 1 }, { x: 2, y: 2 }] }], controller.signal);
  await entered; controller.abort();
  await assert.rejects(backend.execute([{ type: "screenshot" }]), /already executing/);
  release(); await assert.rejects(active);
  assert.equal(state.inputs.length, 1);
  assert.equal(state.captures.length, 1);
  await assert.rejects(backend.execute([{ type: "move", x: 1, y: 1 }]), /approved desktop screenshot/);
  const locked = fixture({ platform: "win32", getFrontmostApp: async () => { throw new Error("Windows desktop is locked or unavailable"); } });
  await assert.rejects(locked.backend.execute([{ type: "screenshot" }]), /locked or unavailable/);
  assert.equal(locked.state.captures.length, 0);
  assert.equal(locked.state.inputs.length, 0);
});
