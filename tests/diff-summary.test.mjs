import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: ["frontend/src/bounty/chat/DiffSummary.tsx"], bundle: true, write: false,
  format: "esm", jsx: "automatic", loader: { ".css": "empty" },
});
const { diffFiles, fencedPatch } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

test("only complete unified hunks count toward the proposed changes in a message", () => {
  const text = [
    "Changed 99 files +200 −80",
    "```diff", "--- a/notes.md", "+++ b/notes.md", "@@ -1 +1 @@", "-before", "+after",
    "@@ -8,2 +8,3 @@", " context", " same", "+another", "```",
    "~~~patch", "--- /dev/null", "+++ b/new file.md", "@@ -0,0 +1,2 @@", "+hello", "+world", "~~~",
    "--- a/old.md", "+++ /dev/null", "@@ -1 +0,0 @@", "-gone", "\\ No newline at end of file",
    "- a bullet after the patch", "+ another bullet",
  ].join("\r\n");
  assert.deepEqual(diffFiles(text), [
    { path: "notes.md", kind: "edited", added: 2, removed: 1 },
    { path: "new file.md", kind: "created", added: 2, removed: 0 },
    { path: "old.md", kind: "deleted", added: 0, removed: 1 },
  ]);
  assert.deepEqual(diffFiles("Changed 2 files +12 −1\n- old\n+ new"), []);
  assert.deepEqual(diffFiles("--- a/test\n+++ b/test\n@@ -1 +1,2 @@\n-old\n+incomplete"), []);
});

test("inline review preserves original line numbers and falls back for partial or mixed fences", () => {
  const patch = "--- a/readme\n+++ b/readme\n@@ -17,2 +21,2 @@\n before\n-old\n+new\n";
  assert.deepEqual(fencedPatch(patch)[0].hunks, [{
    before: 17, after: 21, header: "@@ -17,2 +21,2 @@", lines: [" before", "-old", "+new"],
  }]);
  assert.deepEqual(fencedPatch(patch + "@@ -1 +1 @@\n-old"), []);
  assert.deepEqual(fencedPatch(patch + "an explanation"), []);
});

test("a metadata-only file keeps the complete original patch visible", () => {
  const empty = "diff --git a/empty b/empty\nnew file mode 100644\nindex 0000000..e69de29\n";
  const changed = "diff --git a/n b/n\n--- a/n\n+++ b/n\n@@ -1 +1 @@\n-old\n+new\n";
  assert.deepEqual(fencedPatch(empty + changed), []);
  assert.deepEqual(fencedPatch(changed + empty), []);
});
