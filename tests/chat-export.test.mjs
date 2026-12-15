import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { build } from "esbuild";

let directory, exports, native;
before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "praxa-chat-export-"));
  await build({ entryPoints: { model: "frontend/src/production/chat-export/model.ts", native: "source/electron-main/chat-export/chat-export.ts" }, outdir: directory, outExtension: { ".js": ".mjs" }, bundle: true, format: "esm", platform: "node" });
  [exports, native] = await Promise.all(["model", "native"].map(name => import(pathToFileURL(path.join(directory, `${name}.mjs`)).href)));
});
after(async () => { await rm(directory, { recursive: true, force: true }); });
const user = (id, content, extra = {}) => ({ id, kind: "message", role: "user", content, ...extra });
const assistant = (id, content, extra = {}) => ({ id, kind: "send-message", message: { type: "text", content }, ...extra });
const chat = { id: "group", name: "Design team", participants: [{ id: "ada", name: "Ada" }] };

test("export collects old pages and branch replies once, preserving source order and visible identities", async () => {
  const calls = [];
  const source = {
    async getAgentTranscriptWindow(request) {
      calls.push(request);
      if (request.beforeSeq == null) return { entries: [assistant("new", "[Group speaker: Ada; bot id: ada]\nReady.", { timestampMs: 9, author: { id: "ada", name: "Ada" } })], nextBeforeSeq: -7, threadCounts: {} };
      return { entries: [user("old", "Earlier message"), user("same-time", "Second message", { timestampMs: 9 })], threadCounts: { old: 2 } };
    },
    async getAgentThread(request) {
      assert.deepEqual(request, { id: "group", rootId: "old" });
      return { entries: [user("old", "Earlier message"), assistant("reply", "Thread answer", { timestampMs: 10 }), { kind: "user-attachment", id: "file", file_path: "/tmp/chart.png", file_name: "Chart.png", byteSize: 17, timestampMs: 11 }] };
    },
  };
  const document = await exports.collectChatExport({ chat, source });
  assert.deepEqual(document.messages.map(item => item.id), ["old", "reply", "file", "same-time", "new"]);
  assert.equal(document.messages[0].timestamp, null);
  assert.equal(document.messages[1].threadRootId, "old");
  assert.equal(document.messages.at(-1).author, "Ada");
  assert.equal(document.messages.at(-1).authorId, "ada");
  assert.equal(document.messages.at(-1).text, "Ready.");
  assert.equal(document.messages[2].attachments[0].name, "Chart.png");
  assert.equal(document.messages[2].attachments[0].size, 17);
  assert.equal(calls[1].beforeSeq, -7);
  assert.deepEqual(JSON.parse(exports.formatChatExport(document, "json")), document);
  assert.match(exports.formatChatExport(document, "markdown"), /## Ada/);
});

test("export omits hidden instructions and tool payloads and fails repeated paging or cancellation", async () => {
  for (const entry of [user("hidden", "private", { hidden: true }), { id: "system", kind: "message", role: "system", content: "internal instructions" }, { id: "tool", kind: "tool-call", content: "api-secret" }, { id: "thinking", kind: "thinking", text: "private" }, { id: "permission", kind: "send-message", message: { type: "secret-request", secretRequest: { label: "Secret" } } }]) assert.equal(exports.exportTranscriptEntry(entry, chat), null);
  const image = exports.exportTranscriptEntry({ id: "image", kind: "send-message", message: { type: "attachment", url: "https://person:password@example.com/image.png?token=secret#private" } }, chat);
  assert.equal(image.attachments[0].source, "https://example.com/image.png");
  const source = { getAgentTranscriptWindow: async () => ({ entries: [], threadCounts: {}, nextBeforeSeq: 1 }), getAgentThread: async () => ({ entries: [] }) };
  await assert.rejects(exports.collectChatExport({ chat, source }), /repeated page/);
  const controller = new AbortController();
  const waiting = exports.collectChatExport({ chat, source: { ...source, getAgentTranscriptWindow: () => new Promise(() => {}) }, signal: controller.signal });
  controller.abort();
  await assert.rejects(waiting, error => error.name === "AbortError");
});

test("native export writes only the selected path, honors cancellation/account changes, and keeps existing files on failure", async () => {
  const filePath = path.join(directory, "chat.md");
  let account = "one", canceled = false, switchAccount = false;
  const service = native.createChatExportService({ getAccountKey: () => account, choosePath: async options => { assert.equal(options.filters[0].extensions[0], "md"); if (switchAccount) account = "two"; return { canceled, filePath }; } });
  const request = { filename: "chat.md", content: "# Export\n", format: "markdown" };
  assert.deepEqual(await service.dispatch("save", request), { saved: true, filename: "chat.md" });
  assert.equal(await readFile(filePath, "utf8"), request.content);
  canceled = true;
  assert.deepEqual(await service.dispatch("save", { ...request, content: "Changed" }), { saved: false });
  canceled = false; switchAccount = true;
  await assert.rejects(service.dispatch("save", { ...request, content: "Changed" }), /account changed/);
  assert.equal(await readFile(filePath, "utf8"), request.content);
  assert.equal((await readdir(directory)).some(name => name.startsWith(".praxa-export-")), false);
  await assert.rejects(service.dispatch("save", { ...request, filename: "../chat.md" }), /filename/);
});
