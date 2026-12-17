import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: ["frontend/src/bounty/chat/findings.ts"], bundle: true, write: false, format: "esm",
});
const { labeledEntries, findingRows, markText } = await import("data:text/javascript;base64," +
  Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

test("explicit chat labels carry the right detail, ignoring instructions, quotes and code", () => {
  const entries = labeledEntries([
    "Sort by severity from High to Low.",
    "> [High] Quoted",
    "", "~~~", "## [Low] Sample", "~~~", "",
    "\x60[High] Inline sample\x60", "",
    "## [High] Missing page title", "### Description", "Visible in the tab strip.",
    "## Finding 2 — Duplicate label", "**Severity:** Medium", "On the home page.",
    "## Notes", "Nothing else.", "",
    "- **Low:** Unaligned icon", "- [Info] Line spacing",
  ].join("\r\n"));
  assert.deepEqual(entries.map(r => [r.title, r.level]), [
    ["Missing page title", "High"], ["Duplicate label", "Medium"], ["Unaligned icon", "Low"], ["Line spacing", "Info"],
  ]);
  assert.equal(entries[0].detail, "### Description\nVisible in the tab strip.");
  assert.doesNotMatch(entries[1].detail, /Notes|Line spacing/);
});

test("a table row opens only its own fields, without promoting an unverified status", () => {
  const response = [
    "| Severity | Finding | Notes | Status |", "| --- | --- | --- | --- |",
    "| **Critical** | Blank page | Start screen | Validated |",
    "| Medium | Off center | Layout | Pending |", "| Info | Old note | Detail | Rejected |",
  ].join("\n");
  const rows = findingRows({ id: "a", turns: [{ id: "1", status: "answered", prompt: "Review", response }] }, "", []);
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].id, rows[1].id);
  const page = rows.find(r => r.title === "Blank page");
  assert.equal(page.level, "Critical");
  assert.equal(page.validation, "Pending");
  assert.match(page.detail, /Start screen/);
  assert.doesNotMatch(page.detail, /Layout/);
});

test("a streaming selection survives completion and reload, but stopped output does not persist", () => {
  const pending = { id: "1", status: "pending", prompt: "[Low] Title spacing" };
  const preview = "## [High] Blank screen\nFirst detail.\n";
  const thread = { id: "a", turns: [pending] };
  const live = findingRows(thread, preview, []);
  assert.equal(live.length, 2);
  assert.equal(live[0].streaming, true);
  const turn = { ...pending, status: "answered", response: preview + "Second detail.\n- [Low] Title spacing" };
  const done = findingRows({ ...thread, turns: [turn] }, "", []);
  assert.equal(done.length, 2);
  assert.match(done.find(row => row.id === live[0].id).detail, /Second detail/);
  assert.deepEqual(findingRows({ ...thread, turns: [structuredClone(turn)] }, "", []), done);
  assert.deepEqual(findingRows({ ...thread, turns: [{...turn, status:"stopped"}] }, "", []).map(r => r.title), ["Title spacing"]);
  assert.deepEqual(findingRows({ id:"b", turns:[] }, "", []), []);
});

test("matching reports supersede the chat label only in the originating thread", () => {
  const thread = { id: "a", turns: [{ id: "1", prompt: "Finding: Missing title", status: "answered" }] };
  const report = { id: "r", threadId: "a", title: "Missing   Title", artifact: { severity: "Medium", validation: "Validated" } };
  const [entry] = findingRows(thread, "", []);
  const rows = findingRows(thread, "", [report]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, entry.id);
  assert.equal(rows[0].validation, "Validated");
  assert.equal(findingRows(thread, "", [{...report, threadId: "b"}]).length, 2);
  assert.equal(findingRows(thread, "", [{...report, artifact:{validation:"Rejected"}}]).length, 0);
});

test("a selected passage is a local note with independent status and no report", () => {
  const response = "The calendar has two Monday labels.";
  const turn = { id: "m", prompt: "Calendar", status: "answered", response };
  const original = { id: "a", turns: [turn] };
  const { note, id } = markText(original, turn.id, response, []);
  const thread = { ...original, findingNotes: [note] };
  const [row] = findingRows(thread, "", []);
  assert.equal(row.title, response);
  assert.equal(row.level, "Unrated");
  assert.equal(row.validation, "Pending");
  assert.equal(row.report, undefined);
  const repeat = markText(thread, turn.id, response, []);
  assert.equal(repeat.id, id);
  assert.equal(repeat.note, undefined);
  const stored = structuredClone({ ...thread, findingEdits: { [id]: { level: "Medium", validation: "Validated" } } });
  const [restored] = findingRows(stored, "", []);
  assert.equal(restored.level, "Medium");
  assert.equal(restored.validation, "Validated");
  assert.deepEqual(stored.turns, original.turns);
  assert.deepEqual(findingRows({ id: "b", turns: [turn] }, "", []), []);
});

test("rejected entries stay editable outside totals and can be restored as unrated", () => {
  const thread = { id: "a", turns: [{ id: "m", prompt: "[Low] Extra space", status: "answered" }] };
  const [row] = findingRows(thread, "", []);
  const rejected = { ...thread, findingEdits: { [row.id]: { level: "Medium", validation: "Rejected" } } };
  assert.deepEqual(findingRows(rejected, "", []), []);
  assert.equal(findingRows(rejected, "", [], true)[0].validation, "Rejected");
  const restored = { ...thread, findingEdits: { [row.id]: { level: "Unrated", validation: "Pending" } } };
  assert.equal(findingRows(restored, "", [])[0].level, "Unrated");
  const report = { id: "report", threadId: "a", title: row.title, artifact: { validation: "Pending" } };
  const [linked] = findingRows(thread, "", [report]);
  assert.equal(linked.id, row.id);
  assert.equal(linked.level, "Unrated");
  assert.equal(linked.report, report);
});

test("a heading that starts with inline code ends the preceding entry", () => {
  const rows = labeledEntries("## Finding: Title\n\n## \x60Other\x60 notes\n\nSeverity: High");
  assert.equal(rows[0].level, "Unrated");
});

test("reordering identically titled reports preserves open tab identities", () => {
  const thread = { id: "a", turns: [{ id: "m", prompt: "[Low] Extra space", status: "answered" }] };
  const reports = ["a", "b"].map(id => ({ id, title: "Extra space", threadId: "a", artifact: { validation: "Pending" } }));
  const links = list => findingRows(thread, "", list).map(row => [row.report.id, row.id]).sort();
  assert.deepEqual(links(reports), links([...reports].reverse()));
});
