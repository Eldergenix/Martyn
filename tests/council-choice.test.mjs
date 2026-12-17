import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

// Loads frontend/src/bounty/models/selection.ts with a stand-in for the renderer's storage.
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
globalThis.window = new EventTarget();
const bundle = await build({ entryPoints: ["frontend/src/bounty/models/selection.ts"], bundle: true, write: false, format: "esm", platform: "node" });
const { councilChoice, setCouncilChoice, councilSeats } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

test("Council members are saved without duplicates and capped at three", () => {
  assert.deepEqual(councilChoice(), []);
  let changes = 0;
  window.addEventListener("nullwright-council", () => changes++);
  setCouncilChoice(["a:1", "b:2", "a:1", "c:3", "d:4"]);
  assert.equal(councilSeats, 3);
  assert.deepEqual(councilChoice(), ["a:1", "b:2", "c:3"]);
  assert.equal(councilChoice(), councilChoice(), "the same array is returned until storage changes");
  assert.equal(changes, 1);
  setCouncilChoice([]);
  assert.deepEqual(councilChoice(), []);
  store.set("nullwright:council", "not json");
  assert.deepEqual(councilChoice(), []);
});
