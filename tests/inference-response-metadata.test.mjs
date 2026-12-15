import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { build } from "esbuild";

let directory, metadata, model, cards, exports;
before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "praxa-response-metadata-"));
  await build({ entryPoints: {
    metadata: "source/shared/inference-response-metadata.ts",
    model: "frontend/src/production/model.ts",
    cards: "frontend/src/recovered/features/conversation/message-card-seam.ts",
    exports: "frontend/src/production/chat-export/model.ts",
  }, outdir: directory, outExtension: { ".js": ".mjs" }, bundle: true, format: "esm", platform: "node" });
  [metadata, model, cards, exports] = await Promise.all(["metadata", "model", "cards", "exports"].map(name => import(pathToFileURL(path.join(directory, `${name}.mjs`)).href)));
});
after(async () => { await rm(directory, { recursive: true, force: true }); });

const sourceUrl = "https://example.com/research?topic=tools";
const marker = "citeturn0search0";
const originalText = `[Group speaker: Ada; bot id: ada]\nEvidence supports this.${marker}`;
function responseMetadata() {
  return metadata.extractInferenceResponseMetadata([
    { id: "ws1", type: "web_search_call", status: "completed" },
    { id: "reasoning1", type: "reasoning", encrypted_content: "private-state", summary: [] },
    { id: "output1", type: "message", content: [{ type: "output_text", text: originalText, annotations: [
      { type: "url_citation", url: sourceUrl, title: "Tool research", start_index: originalText.indexOf(marker), end_index: originalText.length },
      { type: "file_citation", file_id: "file-owned", filename: "Notes.md", index: 0 },
    ] }] },
  ], { responseId: "response1" });
}

test("native provenance keeps original item offsets and safe source identities without reasoning state", () => {
  const value = responseMetadata();
  assert.equal(value.responseId, "response1");
  assert.equal(value.sources.length, 2);
  assert.deepEqual(value.sources[0], { id: `url:${sourceUrl}`, type: "url", title: "Tool research", url: sourceUrl });
  assert.equal(value.citations[0].outputItemId, "output1");
  assert.equal(value.citations[0].contentIndex, 0);
  assert.equal(value.citations[0].startIndex, originalText.indexOf(marker));
  assert.equal(value.citations[0].quote, undefined);
  assert.equal(value.sources[1].fileId, "file-owned");
  assert.equal(value.sources[1].url, undefined);
  assert.equal(JSON.stringify(value).includes("private-state"), false);
  assert.deepEqual(value.activities, [{ id: "ws1", type: "web_search_call", status: "completed" }]);
  const merged = metadata.mergeInferenceResponseMetadata(value, { ...value, responseId: "response2", activities: [{ id: "ws1", type: "web_search_call", status: "failed" }] });
  assert.equal(merged.sources.length, 2);
  assert.equal(merged.citations.length, 2);
  assert.equal(merged.responseId, "response2");
  assert.equal(merged.activities[0].status, "failed");
});

test("unsafe or missing source links remain unavailable and streaming citation syntax stays hidden", () => {
  for (const url of ["javascript:alert(1)", "file:///etc/passwd", "https://user:secret@example.com/", "data:text/html,hello", "not a URL"]) assert.equal(metadata.sanitizeResponseSourceUrl(url), undefined);
  const unsafe = metadata.normalizeInferenceResponseMetadata({ sources: [{ id: "bad", type: "url", title: "Unsafe", url: "javascript:alert(1)" }], citations: [{ sourceId: "missing" }], encrypted_content: "never export" });
  const formatted = metadata.responseTextWithSources("Answer.", unsafe);
  assert.match(formatted, /Unsafe \(source unavailable\)/);
  assert.match(formatted, /Source unavailable \(source unavailable\)/);
  assert.doesNotMatch(formatted, /javascript|never export/);
  for (let end = 1; end <= marker.length; end += 1) assert.equal(metadata.responseTextForDisplay(`Answer.${marker.slice(0, end)}`, true), "Answer.");
  assert.equal(metadata.responseTextForDisplay("Citation-like text [1] and [Group therapy]"), "Citation-like text [1] and [Group therapy]");
});

test("saved and reopened group/ordinary messages keep provenance through cleanup, Copy and Markdown/JSON export", async () => {
  const value = responseMetadata();
  const raw = JSON.parse(JSON.stringify({ id: "a1", kind: "send-message", message: { type: "text", content: originalText }, responseMetadata: value, timestampMs: 1, author: { id: "ada", name: "Ada" } }));
  const projected = model.projectTranscriptEntry(raw, 0, "Team", "team");
  assert.equal(projected.text, "Evidence supports this.");
  assert.deepEqual(projected.responseMetadata, value);
  assert.deepEqual(projected.sendMessageText.responseMetadata, value);
  let copied;
  const actions = cards.createMessageCardActions(cards.projectTranscriptMessageCard(projected), { clipboard: { writeText: value => { copied = value; } } });
  assert.equal(await actions.copy(), "copied");
  assert.match(copied, /\[Tool research\]\(https:\/\/example.com\/research\?topic=tools\)/);
  assert.match(copied, /Notes.md \(file citation: file-owned; open in the original chat\)/);
  assert.doesNotMatch(copied, /Group speaker|/);
  const ordinary = model.projectTranscriptEntry({ ...raw, author: undefined }, 0, "Ada");
  assert.equal(ordinary.kind, "send-message");
  assert.deepEqual(ordinary.responseMetadata, value);
  const exported = exports.exportTranscriptEntry(raw, { id: "team", name: "Team" });
  assert.deepEqual(exported.responseMetadata.sources, value.sources);
  assert.deepEqual(exported.responseMetadata.citations, value.citations);
  assert.equal(exported.responseMetadata.activities, undefined);
  const document = { schemaVersion: 1, chat: { id: "team", name: "Team" }, exportedAt: "2026-10-05T00:00:00Z", messages: [exported], attachmentsIncluded: false };
  assert.match(exports.formatChatExport(document, "markdown"), /Sources:\n1\. \[Tool research\]/);
  assert.deepEqual(JSON.parse(exports.formatChatExport(document, "json")).messages[0].responseMetadata, exported.responseMetadata);
  const user = model.projectTranscriptEntry({ id: "user1", kind: "message", role: "user", content: `Please explain ${marker}` }, 0, "Ada");
  assert.equal(user.text, `Please explain ${marker}`);
});

test("web search activities keep their query as a public label", () => {
  const result = metadata.extractInferenceResponseMetadata([
    { id: "ws_1", type: "web_search_call", status: "completed", action: { type: "search", query: "praxa desktop minimap" } },
    { id: "ws_2", type: "web_search_call", status: "failed" },
  ]);
  assert.deepEqual(result.activities, [
    { id: "ws_1", type: "web_search_call", status: "completed", label: "praxa desktop minimap" },
    { id: "ws_2", type: "web_search_call", status: "failed" },
  ]);
});

test("a web search query longer than the label bound is cut to the normalized 256 characters", () => {
  const value = metadata.extractInferenceResponseMetadata([{ id: "ws9", type: "web_search_call", status: "completed", action: { type: "search", query: "q".repeat(300) } }], { responseId: "r" });
  assert.equal(value.activities[0].label.length, 256);
  assert.equal(metadata.normalizeInferenceResponseMetadata(value).activities[0].label.length, 256);
});
