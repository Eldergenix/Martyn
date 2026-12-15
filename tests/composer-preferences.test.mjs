import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-composer-preferences-"));
const output = path.join(directory, "preferences.mjs");
await build({ entryPoints: ["frontend/src/recovered/features/settings/overlay/composer-preferences.ts"], outfile: output, bundle: true, format: "esm", platform: "node" });
const preferences = await import(pathToFileURL(output).href);
test.after(() => rm(directory, { recursive: true, force: true }));

const enter = { key: "Enter", shiftKey: false, altKey: false, metaKey: false, ctrlKey: false };
test("send shortcuts preserve multiline editing and do not submit IME or alternate-modifier events", () => {
  const sends = (event, behavior, text = "hello", isMac = true) => preferences.shouldSubmitComposer(event, behavior, text, isMac);
  assert.equal(sends(enter, "enter"), true);
  assert.equal(sends(enter, "modifier"), false);
  assert.equal(sends(enter, "multiline"), true);
  assert.equal(sends(enter, "multiline", "hello\nworld"), false);
  for (const behavior of ["enter", "multiline", "modifier"]) {
    assert.equal(sends({ ...enter, metaKey: true }, behavior, "hello\nworld"), true);
    assert.equal(sends({ ...enter, ctrlKey: true }, behavior, "hello\nworld", false), true);
    for (const event of [{ ...enter, shiftKey: true }, { ...enter, altKey: true }, { ...enter, isComposing: true }, { ...enter, ctrlKey: true }, { ...enter, key: "Escape" }]) assert.equal(sends(event, behavior), false);
  }
});

test("plain text conversion retains context identity and link destinations without mutating the saved draft", () => {
  const reference = { type: "contextReference", attrs: { kind: "app", id: "github", label: "GitHub" } };
  const document = { type: "doc", content: [{ type: "paragraph", content: [
    { type: "text", text: "Read ", marks: [{ type: "bold" }] },
    { type: "text", text: "the docs", marks: [{ type: "link", attrs: { href: "https://example.com/docs" } }] },
    { type: "text", text: " https://example.com", marks: [{ type: "link", attrs: { href: "https://example.com" } }] },
    reference,
  ] }] };
  const original = JSON.stringify(document);
  const result = preferences.plainTextComposerDocument(document);
  assert.equal(result.content[0].content[1].text, "the docs (https://example.com/docs)");
  assert.equal(result.content[0].content[2].text, " https://example.com");
  assert.deepEqual(result.content[0].content[3], reference);
  assert.ok(result.content[0].content.every(node => node.marks == null));
  assert.equal(JSON.stringify(document), original);
});

test("preferences use native persistence, restore saved values, and survive a rejected write", async () => {
  let stored = JSON.stringify({ schemaVersion: 1, enterBehavior: "modifier", plainText: true, spellcheck: false });
  let rejectWrite = false;
  const persistence = {
    read: async key => { assert.equal(key, "sand.settings.composer.v1"); return stored; },
    write: async (key, value) => { assert.equal(key, "sand.settings.composer.v1"); if (rejectWrite) throw new Error("Disk unavailable"); stored = value; },
  };
  await preferences.initializeComposerPreferences(persistence);
  await preferences.saveComposerPreferences(persistence, { spellcheck: true });
  assert.deepEqual(preferences.parseComposerPreferences(stored), { enterBehavior: "modifier", plainText: true, spellcheck: true });
  rejectWrite = true;
  await preferences.saveComposerPreferences(persistence, { enterBehavior: "enter" });
  rejectWrite = false;
  await preferences.saveComposerPreferences(persistence, { plainText: false });
  assert.deepEqual(preferences.parseComposerPreferences(stored), { enterBehavior: "modifier", plainText: false, spellcheck: true });
  assert.deepEqual(preferences.parseComposerPreferences("broken"), preferences.DEFAULT_COMPOSER_PREFERENCES);
});
