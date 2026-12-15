import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test, { after } from "node:test";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const directory = await mkdtemp(join(tmpdir(), "praxa-workspace-contract-"));
after(async () => { await rm(directory, { recursive: true, force: true }); });
const output = join(directory, "workspace.mjs");
await build({
  stdin: { contents: [
    'export { createPraxaWorkspace } from "./source/node-agent-coordinator/praxa-workspace.ts";',
    'export { praxaHumanComputerArgs } from "./source/node-agent-coordinator/praxa-human-computer-context.ts";',
    'export { createPraxaWorkspaceArtifactsProvider } from "./frontend/src/production/codex-workspace/praxa-workspace-artifacts.ts";',
    'export { retainWorkspaceArtifacts, workspaceArtifactsFromEntries } from "./frontend/src/production/codex-workspace/workspace-files.ts";',
    'export { downloadWorkspaceFile } from "./frontend/src/production/codex-workspace/workspace-file-download.ts";',
    'export { createDraftAttachmentPreviewOwner } from "./frontend/src/production/codex-workspace/draft-attachment-files.ts";',
    'export { createTranscriptAttachmentPreviewOwner } from "./frontend/src/production/codex-workspace/transcript-attachment-files.ts";',
    'export { createTranscriptAttachmentActionsProvider } from "./frontend/src/production/codex-workspace/transcript-attachment-actions.ts";',
  ].join("\n"), resolveDir: process.cwd(), loader: "ts" },
  bundle: true, outfile: output, platform: "node", format: "esm",
  alias: { "@praxa/agent-sdk/contracts": require.resolve("@praxa/agent-sdk/contracts") },
});
const { createPraxaWorkspace, praxaHumanComputerArgs, createPraxaWorkspaceArtifactsProvider, retainWorkspaceArtifacts, workspaceArtifactsFromEntries, downloadWorkspaceFile, createDraftAttachmentPreviewOwner, createTranscriptAttachmentPreviewOwner, createTranscriptAttachmentActionsProvider } = await import(pathToFileURL(output).href);
const fileBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0x0a]);
const computer = { id: "computer-one", state: "running", generation: "generation-one", revision: 1,
  browserAvailable: true, desktopAvailable: true, updatedAt: "2026-10-06T10:00:00Z" };

test("draft attachment preview preserves exact ownership, bounded bytes and stale-read rejection", async () => {
  const attachment = { path: "staged:opaque-path", name: "Screenshot", size: 2, mimeType: "image/png" };
  let attachments = [attachment], current = true, finishText, finishMedia;
  const calls = [];
  const owner = createDraftAttachmentPreviewOwner({ scopeKey: "account-a:composer:chat-one", attachmentsFor: () => attachments,
    assertCurrent: () => { if (!current) throw new Error("The account changed."); }, readers: {
      readAttachmentText: path => { calls.push(["text", path]); return new Promise(resolve => { finishText = resolve; }); },
      resolveAttachmentMedia: path => { calls.push(["media", path]); return new Promise(resolve => { finishMedia = resolve; }); },
      readAttachmentBytes: async (path, limit) => { calls.push(["bytes", path, limit]); return { kind: "bytes", bytes: new Uint8Array([1, 2]) }; },
    } });
  assert.throws(() => owner.filesFor("staged:another-path"), /no longer attached/);
  const provider = owner.filesFor(attachment.path);
  assert.deepEqual((await provider.listDirectory()).entries, [{ ...attachment, kind: "file" }]);
  await assert.rejects(provider.readBytes("staged:another-path", 2), /not attached/);
  assert.equal(calls.length, 0);
  assert.deepEqual((await provider.readBytes(attachment.path, 100 * 1024 * 1024)).bytes, new Uint8Array([1, 2]));
  assert.equal(calls[0][2], 25 * 1024 * 1024);
  await assert.rejects(provider.readBytes(attachment.path, 1), /invalid file preview/);
  const removed = owner.resolveMedia(attachment.path);
  attachments = [];
  finishMedia({ kind: "image", dataUrl: "data:image/png;base64,AQ==", width: 1, height: 1 });
  await assert.rejects(removed, /no longer attached/);
  const count = calls.length;
  await assert.rejects(provider.readBytes(attachment.path, 2), /no longer attached/);
  assert.equal(calls.length, count);
  attachments = [attachment];
  const stale = provider.readText(attachment.path);
  current = false;
  finishText({ kind: "text", text: "private draft", bytes: 13, truncated: false });
  await assert.rejects(stale, /account changed/);
});

test("transcript attachment preview retains original metadata and its exact message owner", async () => {
  const attachment = { path: "staged:shared-file", name: "Original name.md", size: 2, mimeType: "text/markdown" };
  const original = { kind: "message", id: "pending-original", role: "user", author: "You", text: "", timestampMs: 1, delivery: "pending", attachments: [attachment] };
  const other = { ...original, id: "another-message", attachments: [{ ...attachment, name: "Another name.md" }] };
  let entries = [original, other];
  const calls = [];
  const owner = createTranscriptAttachmentPreviewOwner({ scopeKey: "account-a:session-a:chat-one", assertCurrent() {}, entriesFor: () => entries,
    readersFor: entry => ({
      readAttachmentText: async path => { calls.push([entry.id, path]); return { kind: "text", text: entry.id, bytes: 2, truncated: false }; },
      readAttachmentBytes: async () => null, resolveAttachmentMedia: async () => null,
    }) });
  assert.throws(() => owner.filesFor("missing-entry", attachment.path), /no longer attached to this message/);
  assert.throws(() => owner.filesFor(original.id, "staged:another-file"), /no longer attached to this message/);
  const provider = owner.filesFor(original.id, attachment.path);
  assert.equal(provider.scopeKey, JSON.stringify([owner.scopeKey, original.id, attachment.path]));
  const listing = await provider.listDirectory();
  assert.deepEqual(listing.entries, [{ ...attachment, kind: "file" }]);
  listing.entries[0].path = "staged:another-file";
  attachment.name = "Changed name"; attachment.size = 10; attachment.mimeType = "text/plain";
  assert.deepEqual((await provider.listDirectory()).entries, [{ path: attachment.path, name: "Original name.md", size: 2, mimeType: "text/markdown", kind: "file" }]);
  await assert.rejects(provider.listDirectory("/workspace"), /no folder listing/);
  await assert.rejects(provider.readText("staged:another-file"), /not attached to the retained message/);
  assert.equal(calls.length, 0);
  assert.equal((await provider.readText(attachment.path)).text, original.id);
  assert.deepEqual(calls, [[original.id, attachment.path]]);
  entries = [other];
  await assert.rejects(provider.readText(attachment.path), /no longer attached to this message/);
  assert.throws(() => owner.filesFor(original.id, attachment.path), /no longer attached to this message/);
  assert.equal(calls.length, 1);
  assert.equal((await owner.filesFor(other.id, attachment.path).readText(attachment.path)).text, other.id);
});

test("transcript attachment preview rejects removal and stale sessions before and after reads", async () => {
  const attachment = { path: "staged:shared-file", name: "Original.png", mimeType: "image/png" };
  const original = { kind: "message", id: "original", role: "user", author: "You", text: "", timestampMs: 1, attachments: [attachment] };
  const other = { ...original, id: "another-message" };
  let entries = [original, other], current = true, finishText, finishBytes, finishMedia;
  const calls = [];
  const owner = createTranscriptAttachmentPreviewOwner({ scopeKey: "account-a:session-a:chat-one", entriesFor: () => entries,
    assertCurrent: () => { if (!current) throw new Error("The attachment session changed."); },
    readersFor: entry => ({
      readAttachmentText: path => { calls.push(["text", entry.id, path]); return new Promise(resolve => { finishText = resolve; }); },
      readAttachmentBytes: path => { calls.push(["bytes", entry.id, path]); return new Promise(resolve => { finishBytes = resolve; }); },
      resolveAttachmentMedia: path => { calls.push(["media", entry.id, path]); return new Promise(resolve => { finishMedia = resolve; }); },
    }) });
  const provider = owner.filesFor(original.id, attachment.path);
  current = false;
  assert.throws(() => owner.filesFor(original.id, attachment.path), /session changed/);
  await assert.rejects(provider.readText(attachment.path), /session changed/);
  assert.equal(calls.length, 0);
  current = true;
  const removed = provider.readText(attachment.path);
  entries = [other];
  finishText({ kind: "text", text: "Original private text", bytes: 21, truncated: false });
  await assert.rejects(removed, /no longer attached to this message/);
  entries = [original, other];
  const stale = provider.readBytes(attachment.path, 2);
  current = false;
  finishBytes({ kind: "bytes", bytes: new Uint8Array([1, 2]) });
  await assert.rejects(stale, /session changed/);
  current = true;
  const removedMedia = provider.resolveMedia(attachment.path);
  entries = [other];
  finishMedia({ kind: "image", dataUrl: "data:image/png;base64,AQ==", width: 1, height: 1 });
  await assert.rejects(removedMedia, /no longer attached to this message/);
  assert.ok(calls.every(([, entryId, path]) => entryId === original.id && path === attachment.path));
});

test("transcript attachment preview clamps and validates byte limits before exposing data", async () => {
  const attachment = { path: "staged:bounded-file", name: "Original.bin" };
  const entry = { kind: "message", id: "original", role: "user", author: "You", text: "", timestampMs: 1, attachments: [attachment] };
  let result = { kind: "bytes", bytes: new Uint8Array([1, 2]) };
  const calls = [];
  const owner = createTranscriptAttachmentPreviewOwner({ scopeKey: "account-a:session-a:chat-one", assertCurrent() {}, entriesFor: () => [entry],
    readersFor: () => ({
      readAttachmentText: async () => null, resolveAttachmentMedia: async () => null,
      readAttachmentBytes: async (path, limit) => { calls.push([path, limit]); return result; },
    }) });
  const provider = owner.filesFor(entry.id, attachment.path);
  for (const limit of [NaN, Infinity, 0, .5]) await assert.rejects(provider.readBytes(attachment.path, limit), /preview limit is invalid/);
  await assert.rejects(provider.readBytes("staged:another-file", 2), /not attached to the retained message/);
  assert.equal(calls.length, 0);
  assert.deepEqual((await provider.readBytes(attachment.path, 100 * 1024 * 1024)).bytes, result.bytes);
  assert.equal(calls[0][1], 25 * 1024 * 1024);
  await provider.readBytes(attachment.path, 2.9);
  assert.equal(calls[1][1], 2);
  await assert.rejects(provider.readBytes(attachment.path, 1), /invalid file preview/);
  result = { kind: "bytes", bytes: [1] };
  await assert.rejects(provider.readBytes(attachment.path, 2), /invalid file preview/);
});

function fixture(options = {}) {
  const state = { current: true, calls: [], cancelled: 0, bytes: fileBytes, foreignGeneration: false,
    artifact: { id: "artifact-one", name: "report.docx", mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: fileBytes.length, sha256: createHash("sha256").update(fileBytes).digest("hex"), conversationId: "conversation-one",
      createdAt: "2026-10-06T10:00:00Z", state: "available" } };
  const assertCurrent = () => { if (!state.current) throw new Error("The account changed."); };
  const completed = (action, value, resource = computer) => ({ id: `operation-${action}`, action, capability: "computer", state: "completed", revision: 1, actionFingerprint: `action-${action}`,
    resource: { kind: "computer", id: resource.id, revision: resource.revision,
      generation: state.foreignGeneration ? "another-generation" : resource.generation }, result: { value } });
  const client = {
    operations: { execute: async request => { state.calls.push(["export", request]); return completed(request.action, state.artifact); } },
    artifacts: {
      list: async query => { state.calls.push(["list", query]); return { items: [state.artifact], nextCursor: "page-two" }; },
      get: async id => { state.calls.push(["get", id]); return state.artifact; },
      download: async id => { state.calls.push(["download", id]); return new Response(state.bytes, { headers: { "content-length": String(state.bytes.length) } }); },
    },
  };
  const workspace = createPraxaWorkspace({ client, assertCurrent, ...options, resolveConversation: async id => {
    assert.equal(id, "desktop-one"); return { conversationId: "conversation-one" };
  }, computerAdapter: { dispatch: async (method, args) => {
    state.calls.push([method, args]);
    if (method === "getPraxaComputerStatus") return computer;
    if (method === "executePraxaComputerAction") return completed(args.action, {
      isFile: true, isDirectory: false, isSymbolicLink: false, size: fileBytes.length, mtime: "2026-10-06T10:00:00Z",
    });
    throw new Error(`Unexpected method ${method}`);
  } } });
  return { state, client, workspace, assertCurrent };
}

test("platform file previews use the owned Computer resource independently of legacy conversation IDs", async () => {
  const scopes = [];
  const { state, workspace } = fixture({ isPlatformConversation: async id => {
    scopes.push(id); return true;
  } });
  const result = await workspace.dispatch("readPraxaWorkspaceBytes", { agentId: "desktop-one",
    path: "/workspace/report.docx", requestId: "platform-download" });
  assert.deepEqual(result.value.bytes, new Uint8Array(fileBytes));
  assert.deepEqual(scopes, ["conversation-one"]);
  for (const [method, args] of state.calls) {
    if (method === "export") assert.equal(args.conversationId, undefined);
    if (method === "executePraxaComputerAction") assert.equal(args.context.conversationId, undefined);
  }
});

test("platform Computer controls preserve resource and nonce after proving the chat owner", async () => {
  const signal = new AbortController().signal;
  const args = { computer, action: "readFile", input: { path: "/workspace/report.docx" },
    context: { conversationId: "platform-chat", idempotencyKey: "original-human-intent" } };
  assert.equal(await praxaHumanComputerArgs(args, async () => false, signal), args, "legacy controls stay unchanged");
  const account = await praxaHumanComputerArgs(args, async id => {
    assert.equal(id, "platform-chat"); return true;
  }, signal);
  assert.deepEqual(account, { ...args, context: { idempotencyKey: "original-human-intent" } });
  assert.equal(args.context.conversationId, "platform-chat", "the renderer's original intent is not mutated");
  await assert.rejects(praxaHumanComputerArgs(args, async () => { throw new Error("Foreign chat"); }, signal), /Foreign chat/);
});

test("Office downloads retain the canonical resource and exact original bytes, with stale generation rejection", async () => {
  const { workspace, state } = fixture();
  const request = { agentId: "desktop-one", path: "/workspace/report.docx", requestId: "download-one", computerId: computer.id, generation: computer.generation };
  const result = await workspace.dispatch("readPraxaWorkspaceBytes", request);
  assert.deepEqual(result.value.bytes, new Uint8Array(fileBytes));
  const exported = state.calls.find(call => call[0] === "export")[1];
  assert.deepEqual(exported.resource, { kind: "computer", id: computer.id, revision: computer.revision, generation: computer.generation });
  assert.equal(exported.arguments.mediaType, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal(exported.arguments.path, "report.docx");
  await workspace.dispatch("readPraxaWorkspaceBytes", { ...request, path: "/workspace/report.xlsx", requestId: "download-two" });
  assert.equal(state.calls.filter(call => call[0] === "export").at(-1)[1].arguments.mediaType, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  const exportedCount = state.calls.filter(call => call[0] === "export").length;
  await assert.rejects(workspace.dispatch("readPraxaWorkspaceBytes", { ...request, generation: "stale-generation" }), /Computer changed/);
  state.foreignGeneration = true;
  await assert.rejects(workspace.dispatch("readPraxaWorkspaceBytes", request), /another Computer operation or generation/);
  await assert.rejects(workspace.dispatch("readPraxaWorkspaceBytes", { ...request, path: "/workspace/../../private" }), /inside your Praxa workspace/);
  assert.equal(state.calls.filter(call => call[0] === "export").length, exportedCount);
});

test("same-path artifact previews retain their exact chat owner", async () => {
  const calls = [];
  const own = { id: "own", agentId: "chat-one", entryId: "entry-one", path: "/workspace/report.png", name: "report.png", kind: "file", timestampMs: 1 };
  const foreign = { ...own, id: "foreign", agentId: "chat-two", entryId: "entry-two" };
  const provider = createPraxaWorkspaceArtifactsProvider({ accountKey: "account-one", agentId: own.agentId,
    artifacts: [own, foreign, { ...foreign, id: "foreign-only", path: "/workspace/private.png" }], assertCurrent: () => {},
    client: { call: async (method, args) => {
      calls.push([method, args]);
      if (method === "readPraxaWorkspaceText") return { kind: "text", text: "Own file", bytes: 8, truncated: false };
      if (method === "readPraxaWorkspaceBytes") return { kind: "bytes", bytes: new Uint8Array([1, 2]) };
      if (method === "resolvePraxaWorkspaceMedia") return null;
      throw new Error(`Unexpected method ${method}`);
    } },
    fallback: { scopeKey: "legacy", label: "Legacy", readText: async () => { throw new Error("Legacy reads must not run."); } },
  });
  assert.equal((await provider.readText(own.path)).text, "Own file");
  assert.deepEqual((await provider.readBytes(own.path, 1024)).bytes, new Uint8Array([1, 2]));
  assert.equal(await provider.resolveMedia(own.path), null);
  assert.ok(calls.every(([, args]) => args.agentId === own.agentId && args.path === own.path));
  const count = calls.length;
  await assert.rejects(provider.readText("/workspace/private.png"), /unavailable in this chat/);
  assert.equal(calls.length, count);
});

test("artifact previews survive streaming prose and reject removed or replaced retained files", async () => {
  const attachment = { path: "/workspace/report.txt", name: "report.txt", size: 8, mimeType: "text/plain" };
  const entry = { kind: "message", id: "entry-one", timestampMs: 1, attachments: [attachment], text: "Working" };
  let inventory = workspaceArtifactsFromEntries("chat-one", [entry]);
  const original = inventory;
  const requests = [];
  const provider = createPraxaWorkspaceArtifactsProvider({ accountKey: "account-one", agentId: "chat-one",
    artifacts: original, artifactsFor: () => inventory, assertCurrent() {},
    client: { call(method, args) {
      let resolve;
      const promise = new Promise(done => { resolve = done; });
      requests.push({ method, args, resolve });
      return promise;
    } }, fallback: { scopeKey: "legacy", label: "Legacy" },
  });
  const first = provider.readText(attachment.path);
  inventory = retainWorkspaceArtifacts(inventory, workspaceArtifactsFromEntries("chat-one", [{ ...entry, text: "Working on the next step" }]));
  assert.equal(inventory, original, "Prose updates retain the actual file projection used by provider memoization");
  requests[0].resolve({ kind: "text", text: "Own file", bytes: 8, truncated: false });
  assert.equal((await first).text, "Own file");
  assert.equal(requests[0].args.agentId, "chat-one");

  const removed = provider.readBytes(attachment.path, 1024);
  inventory = workspaceArtifactsFromEntries("chat-two", [entry]);
  requests[1].resolve({ kind: "bytes", bytes: new Uint8Array([1, 2]) });
  await assert.rejects(removed, /unavailable in this chat/);
  const count = requests.length;
  await assert.rejects(provider.readText(attachment.path), /unavailable in this chat/);
  assert.equal(requests.length, count, "Another chat's same path cannot dispatch a read");

  inventory = original;
  const replaced = provider.readText(attachment.path);
  inventory = retainWorkspaceArtifacts(inventory, workspaceArtifactsFromEntries("chat-one", [{ ...entry, attachments: [{ ...attachment, size: 9 }] }]));
  assert.notEqual(inventory, original, "File metadata updates invalidate provider memoization");
  requests[2].resolve({ kind: "text", text: "Old file", bytes: 8, truncated: false });
  await assert.rejects(replaced, /changed while it was being read/);
  assert.equal((await provider.listDirectory()).entries, inventory, "The stable reader uses current membership");
});

test("saved artifacts list and download require the exact conversation without waking a Computer", async () => {
  const { workspace, state } = fixture();
  const page = await workspace.dispatch("listPraxaWorkspaceArtifacts", { agentId: "desktop-one", cursor: "page-one" });
  assert.equal(page.value.items[0].path, "praxa-artifact:artifact-one");
  assert.equal(page.value.nextCursor, "page-two");
  assert.deepEqual(state.calls[0], ["list", { conversationId: "conversation-one", limit: 50, cursor: "page-one" }]);
  const downloaded = await workspace.dispatch("readPraxaWorkspaceArtifactBytes", { agentId: "desktop-one", path: "praxa-artifact:artifact-one", maxBytes: 1024 });
  assert.deepEqual(downloaded.value.bytes, new Uint8Array(fileBytes));
  assert.equal(state.calls.some(call => call[0] === "getPraxaComputerStatus"), false);
  state.artifact = { ...state.artifact, conversationId: "another-conversation" };
  const count = state.calls.filter(call => call[0] === "download").length;
  await assert.rejects(workspace.dispatch("readPraxaWorkspaceArtifactBytes", { agentId: "desktop-one", path: "praxa-artifact:artifact-one" }), /another chat/);
  await assert.rejects(workspace.dispatch("listPraxaWorkspaceArtifacts", { agentId: "desktop-one" }), /another chat/);
  state.artifact = { ...state.artifact, conversationId: "conversation-one", id: "another-artifact" };
  await assert.rejects(workspace.dispatch("readPraxaWorkspaceArtifactBytes", { agentId: "desktop-one", path: "praxa-artifact:artifact-one" }), /another artifact/);
  assert.equal(state.calls.filter(call => call[0] === "download").length, count);
});

test("artifact readers reject corruption, oversize files and account changes during a stream", async () => {
  const { workspace, state, client } = fixture();
  const request = { agentId: "desktop-one", path: "praxa-artifact:artifact-one" };
  state.bytes = Buffer.from([1, 2, 3, 4, 5, 6, 7]);
  await assert.rejects(workspace.dispatch("readPraxaWorkspaceArtifactBytes", request), /integrity check/);
  const capped = await workspace.dispatch("readPraxaWorkspaceArtifactBytes", { ...request, maxBytes: 1 });
  assert.deepEqual(capped.value, { kind: "too-large", size: fileBytes.length });
  client.artifacts.download = async () => ({ redirected: false, headers: new Headers(), body: { getReader: () => ({
    read: async () => { state.current = false; return { done: false, value: new Uint8Array(fileBytes) }; },
    cancel: async () => { state.cancelled += 1; }, releaseLock() {},
  }) } });
  await assert.rejects(workspace.dispatch("readPraxaWorkspaceArtifactBytes", request), /account changed/);
  assert.equal(state.cancelled, 1);
});

test("canonical artifact providers do not send invented local paths through the legacy reader", async () => {
  const calls = [];
  let current = true;
  const provider = createPraxaWorkspaceArtifactsProvider({ accountKey: "account-one", agentId: "desktop-one", artifacts: [],
    assertCurrent: () => { if (!current) throw new Error("account changed"); },
    client: { call: async (method, args) => { calls.push([method, args]); return { kind: "bytes", bytes: new Uint8Array(fileBytes) }; } },
    fallback: { scopeKey: "legacy", label: "Legacy", readBytes: async () => { throw new Error("Legacy read must not run."); } },
  });
  assert.deepEqual((await provider.readBytes("praxa-artifact:artifact-one", 1024)).bytes, new Uint8Array(fileBytes));
  assert.deepEqual(calls[0], ["readPraxaWorkspaceArtifactBytes", { path: "praxa-artifact:artifact-one", maxBytes: 1024, agentId: "desktop-one" }]);
  await assert.rejects(provider.readBytes("/Users/another-account/private.docx", 1024), /current account/);
  current = false;
  await assert.rejects(provider.readBytes("praxa-artifact:artifact-one", 1024), /account changed/);
  assert.equal(calls.length, 1);
});

test("download uses the full binary source, and account changes prevent initiating a save", async () => {
  const original = { document: globalThis.document, window: globalThis.window, createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
  let blob, link, saves = 0;
  globalThis.document = { createElement: () => (link = { click: () => { saves += 1; }, remove() {} }), body: { append() {} } };
  globalThis.window = { setTimeout: callback => { callback(); } };
  URL.createObjectURL = value => { blob = value; return "blob:test"; };
  URL.revokeObjectURL = () => {};
  try {
    const file = { name: "report.docx", kind: "file", path: "praxa-artifact:artifact-one", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
    await downloadWorkspaceFile({ readBytes: async () => ({ kind: "bytes", bytes: new Uint8Array(fileBytes) }) }, file);
    assert.deepEqual(Buffer.from(await blob.arrayBuffer()), fileBytes);
    assert.equal(blob.type, file.mimeType); assert.equal(link.download, file.name); assert.equal(saves, 1);
    let current = true;
    await assert.rejects(downloadWorkspaceFile({ readBytes: async () => { current = false; return { kind: "bytes", bytes: new Uint8Array(fileBytes) }; } }, file,
      () => { if (!current) throw new Error("account changed"); }), /account changed/);
    assert.equal(saves, 1);
  } finally {
    globalThis.document = original.document; globalThis.window = original.window;
    URL.createObjectURL = original.createObjectURL; URL.revokeObjectURL = original.revokeObjectURL;
  }
});


test("streaming updates retain message attachment actions and their exact entry owner", async () => {
  const attachment = { path: "same-resource", name: "photo.png", mimeType: "image/png", size: 2 };
  let current = true;
  let finishLegacyBytes;
  let entries = [{ kind: "message", id: "message-one", role: "user", author: "You", text: "Prompt", timestampMs: 1, attachments: [attachment] }];
  const calls = [];
  const opened = [];
  const assertCurrent = () => { if (!current) throw new Error("The account changed."); };
  const owner = createTranscriptAttachmentPreviewOwner({ scopeKey: "account:chat-one", assertCurrent, entriesFor: () => entries,
    readersFor: entry => ({
      readAttachmentText: async path => { calls.push([entry.id, path]); return { kind: "text", text: "original", bytes: 8, truncated: false }; },
      readAttachmentBytes: async path => { calls.push([entry.id, path]); return entry.id === "legacy-file" && finishLegacyBytes === null
        ? new Promise(resolve => { finishLegacyBytes = resolve; }) : { kind: "bytes", bytes: new Uint8Array([1, 2]) }; },
      resolveAttachmentMedia: async path => { calls.push([entry.id, path]); return { kind: "image", dataUrl: "data:image/png;base64,AQ==", width: 1, height: 1 }; },
    }),
  });
  const actionsFor = createTranscriptAttachmentActionsProvider({ owner, assertCurrent,
    onOpen: (file, provider, trigger) => opened.push({ file, provider, trigger }),
  });
  const first = actionsFor(entries[0]);
  entries = [{ ...entries[0], text: "Updated authored text", delivery: "sent" }];
  assert.equal(actionsFor(entries[0]), first);
  assert.equal(actionsFor({ ...entries[0], role: "assistant" }), first);
  assert.equal(actionsFor({ ...entries[0], attachments: [] }), undefined);
  await first.resolveMedia(attachment.path);
  const trigger = {};
  first.onOpenAttachment(attachment, trigger);
  assert.equal(opened[0].trigger, trigger);
  assert.equal((await opened[0].provider.listDirectory()).entries[0].name, attachment.name);
  assert.deepEqual(calls, [["message-one", attachment.path]]);
  entries = [{ ...entries[0], id: "message-two" }];
  await assert.rejects(first.resolveMedia(attachment.path), /no longer attached to this message/);
  await assert.rejects(first.readAttachmentBytes(attachment.path, 2), /no longer attached to this message/);
  assert.throws(() => first.onOpenAttachment(attachment, trigger), /no longer attached to this message/);
  assert.equal(opened.length, 1);

  const assistant = { ...entries[0], id: "assistant-one", role: "assistant", author: "Praxa" };
  entries.push(assistant);
  const assistantActions = actionsFor(assistant);
  assert.ok(assistantActions, "Ordinary agent attachments have the retained preview actions");
  await assistantActions.resolveMedia(attachment.path);
  assistantActions.onOpenAttachment(attachment, trigger);
  assert.equal(opened[1].provider.scopeKey, JSON.stringify([owner.scopeKey, assistant.id, attachment.path]));
  assert.deepEqual(calls.at(-1), [assistant.id, attachment.path]);
  entries[1] = { ...assistant, text: "Streaming response", delivery: "streaming" };
  assert.equal(actionsFor(entries[1]), assistantActions);

  const legacy = { kind: "send-message", id: "legacy-file", message: { type: "attachment", url: "file:///workspace/report.pdf", alt: "Image caption.png" }, timestampMs: 2 };
  const media = { ...legacy, id: "legacy-media", message: { type: "attachment", url: "/workspace/sketch.png" } };
  const box = { ...legacy, id: "computer-card", message: { type: "attachment", url: "sand://box?request=one" } };
  const link = { ...legacy, id: "link-card", message: { type: "attachment", url: "https://example.test/report.pdf" } };
  const otherCard = { ...legacy, id: "text-card", message: { type: "text", text: "No attached file" } };
  entries.push(legacy, media, box, link, otherCard);
  for (const rejected of [box, link, otherCard]) {
    assert.equal(actionsFor(rejected), undefined, "Non-file cards acquire no file actions");
    assert.throws(() => owner.filesFor(rejected.id, rejected.message.url ?? legacy.message.url), /no longer attached to this message/);
  }
  assert.equal(actionsFor({ ...legacy, message: { type: "attachment", url: "" } }), undefined);
  const legacyActions = actionsFor(legacy);
  assert.ok(legacyActions);
  legacyActions.onOpenAttachment({ path: legacy.message.url, name: "report.pdf" }, trigger);
  const legacyProvider = opened[2].provider;
  assert.equal(legacyProvider.scopeKey, JSON.stringify([owner.scopeKey, legacy.id, legacy.message.url]));
  assert.deepEqual((await legacyProvider.listDirectory()).entries, [{ path: legacy.message.url, name: "report.pdf", kind: "file" }]);
  assert.throws(() => legacyActions.onOpenAttachment(attachment, trigger), /no longer attached to this message/);
  await actionsFor(media).resolveMedia(media.message.url);
  assert.deepEqual(calls.at(-1), [media.id, media.message.url]);
  finishLegacyBytes = null;
  const pendingLegacyBytes = legacyActions.readAttachmentBytes(legacy.message.url, 2);
  const otherLegacy = { ...legacy, id: "replacement-file" };
  entries = entries.filter(entry => entry.id !== legacy.id).concat(otherLegacy);
  finishLegacyBytes({ kind: "bytes", bytes: new Uint8Array([1, 2]) });
  await assert.rejects(pendingLegacyBytes, /no longer attached to this message/);
  await assert.rejects(legacyProvider.readText(legacy.message.url), /no longer attached to this message/);
  assert.throws(() => legacyActions.onOpenAttachment({ path: legacy.message.url, name: "report.pdf" }, trigger), /no longer attached to this message/);
  assert.equal(opened.length, 3, "Another entry at the same path cannot authorize the old file action");
  current = false;
  await assert.rejects(assistantActions.resolveMedia(attachment.path), /account changed/);
  await assert.rejects(actionsFor(otherLegacy).readAttachmentBytes(legacy.message.url, 2), /account changed/);
});
