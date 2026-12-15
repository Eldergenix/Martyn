import assert from "node:assert/strict";
import { mkdtemp, mkdir, open, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = await mkdtemp(path.join(os.tmpdir(), "composer-attachments-"));
const output = path.join(temporary, "service.mjs");
await build({ stdin: { contents: `
export { createComposerAttachmentService } from "./source/electron-main/attachments/composer-attachments.ts";
export { createAttachmentEdgePort } from "./source/electron-main/attachments/attachments.ts";
export { getFilePreviewKind, previewKindNeedsBytes } from "./source/shared/media/file-preview-kind.ts";
`, resolveDir: root, loader: "ts" }, outfile: output, bundle: true, platform: "node", format: "esm" });
const { createComposerAttachmentService, createAttachmentEdgePort, getFilePreviewKind, previewKindNeedsBytes } = await import(pathToFileURL(output).href);
test.after(() => rm(temporary, { recursive: true, force: true }));

test("native selection reads bounded regular files and does not follow folder symlinks", async () => {
  const directory = path.join(temporary, "selected");
  await mkdir(directory);
  await writeFile(path.join(directory, "message.txt"), "selected contents");
  await writeFile(path.join(directory, ".hidden"), "hidden contents");
  const outside = path.join(temporary, "outside.txt");
  await writeFile(outside, "outside contents");
  await symlink(outside, path.join(directory, "linked.txt"));
  const service = createComposerAttachmentService({ pickPaths: async () => [directory], getCaptureSources: async () => { throw new Error("unexpected capture"); } });
  const result = await service.pickFilesAndFolders();
  assert.equal(result.files.length, 1);
  assert.equal(result.files[0].name, "selected__message.txt");
  assert.equal(Buffer.from(result.files[0].bytes).toString(), "selected contents");
  assert.ok(result.notices.some(value => value.includes("Symbolic links")));
  assert.ok(result.notices.some(value => value.includes("Hidden files")));
});

test("remaining count and per-file limit prevent excess reads", async () => {
  const first = path.join(temporary, "first.txt");
  const second = path.join(temporary, "second.txt");
  const large = path.join(temporary, "too-large.txt");
  await writeFile(first, "first");
  await writeFile(second, "second");
  const handle = await open(large, "w");
  await handle.truncate(25 * 1024 * 1024 + 1);
  await handle.close();
  let dialogs = 0;
  const service = createComposerAttachmentService({ pickPaths: async () => { dialogs += 1; return [large, first, second]; }, getCaptureSources: async () => [] });
  assert.deepEqual(await service.pickFilesAndFolders(0), { files: [], notices: [] });
  assert.equal(dialogs, 0);
  const result = await service.pickFilesAndFolders(1);
  assert.deepEqual(result.files.map(file => file.name), ["first.txt"]);
  assert.ok(result.notices.some(value => value.includes("too large")));
});

test("capture requires explicit source listing and a single-use selection", async () => {
  const requests = [];
  const png = Buffer.from("test png");
  const thumbnail = { isEmpty: () => false, toDataURL: () => "data:image/png;base64,dGVzdA==", toPNG: () => png };
  const service = createComposerAttachmentService({ pickPaths: async () => null, getCaptureSources: async options => { requests.push(options); return [{ id: "window:42:0", name: "Selected app", thumbnail }]; } });
  assert.equal(requests.length, 0);
  await assert.rejects(service.captureSource("window:42:0"), /Choose a screen or app/);
  assert.equal(requests.length, 0);
  const sources = await service.listCaptureSources("window");
  assert.deepEqual(requests[0].types, ["window"]);
  assert.equal(sources[0].kind, "window");
  assert.notEqual(sources[0].id, "window:42:0");
  const result = await service.captureSource(sources[0].id);
  assert.deepEqual(Buffer.from(result.files[0].bytes), png);
  assert.match(result.files[0].name, /^Appshot-Selected app-/);
  await assert.rejects(service.captureSource(sources[0].id), /Choose a screen or app/);
  assert.equal(requests.length, 2);
});

function stagedReader(directory, overrides = {}) {
  const remoteCalls = [];
  const failures = [];
  let sequence = 0;
  const port = createAttachmentEdgePort({
    legs: {
      readAttachmentText: async request => { remoteCalls.push(["text", request]); return null; },
      readAttachmentChunk: async request => { remoteCalls.push(["bytes", request]); return null; },
      ...overrides.legs,
    },
    getStagingDir: () => directory,
    isWithinStagingDir: value => {
      const relative = path.relative(directory, value);
      return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
    },
    previewByteCap: overrides.previewByteCap ?? 25 * 1024 * 1024,
    getFilePreviewKind,
    previewKindNeedsBytes,
    byteLimitForName: () => 25 * 1024 * 1024,
    onEdgeFailure: failure => failures.push(failure),
    now: () => 1,
    ...(overrides.useDefaultUUID ? {} : { randomUUID: () => `staged-${++sequence}` }),
  });
  return { port, remoteCalls, failures };
}

async function stage(port, name, contents) {
  const result = await port.stageBytes(name, new Uint8Array(contents));
  assert.equal(result.ok, true);
  return result.path;
}

test("staged attachment production UUID default does not depend on global crypto", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: undefined });
  try {
    const { port, failures } = stagedReader(path.join(temporary, "production-uuid"), { useDefaultUUID: true });
    const contents = Buffer.from("Native staging default");
    const stagedPath = await stage(port, "notes.txt", contents);
    assert.match(path.basename(stagedPath), /^1-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.txt$/);
    assert.deepEqual(await readFile(stagedPath), contents);
    assert.deepEqual(failures, []);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "crypto", descriptor);
    else delete globalThis.crypto;
  }
});

test("staged attachment reads return structured text and original bytes without remote access", async () => {
  const { port, remoteCalls } = stagedReader(path.join(temporary, "staged-reads"));
  const contents = Buffer.from("Local preview ✓\n");
  const stagedPath = await stage(port, "notes.txt", contents);
  assert.deepEqual(await port.readText(pathToFileURL(stagedPath).href), { kind: "text", text: contents.toString(), truncated: false, bytes: contents.length });
  assert.deepEqual(await port.readBytes(stagedPath, contents.length), { kind: "bytes", bytes: new Uint8Array(contents) });
  for (const name of ["image.png", "audio.mp3", "original.bin"]) {
    const source = await stage(port, name, Buffer.from([1, 2, 3]));
    assert.deepEqual(await port.readBytes(source), { kind: "bytes", bytes: new Uint8Array([1, 2, 3]) });
  }
  assert.deepEqual(remoteCalls, []);
});

test("staged attachment text keeps bounded truncation and binary classification", async () => {
  const { port, remoteCalls } = stagedReader(path.join(temporary, "staged-text"));
  const large = Buffer.alloc(64 * 1024 + 9, "a");
  const textPath = await stage(port, "long.md", large);
  assert.deepEqual(await port.readText(textPath), { kind: "text", text: "a".repeat(64 * 1024), truncated: true, bytes: large.length });
  const binaryPath = await stage(port, "binary.txt", Buffer.from([97, 0, 98]));
  assert.deepEqual(await port.readText(binaryPath), { kind: "binary", bytes: 3 });
  const documentPath = await stage(port, "document.pdf", Buffer.from("non-text type"));
  assert.deepEqual(await port.readText(documentPath), { kind: "binary", bytes: 13 });
  assert.deepEqual(remoteCalls, []);
});

test("staged attachment byte reads honor the requested and existing preview caps", async () => {
  const { port, remoteCalls } = stagedReader(path.join(temporary, "staged-caps"), { previewByteCap: 8 });
  const source = await stage(port, "original.bin", Buffer.alloc(9));
  assert.deepEqual(await port.readBytes(source, 100), { kind: "too-large", size: 9 });
  const smaller = await stage(port, "notes.txt", Buffer.from("four"));
  assert.deepEqual(await port.readBytes(smaller, 3), { kind: "too-large", size: 4 });
  assert.deepEqual(await port.readBytes(smaller, 4), { kind: "bytes", bytes: new Uint8Array(Buffer.from("four")) });
  assert.deepEqual(await port.readText(smaller), { kind: "text", text: "four", truncated: false, bytes: 4 });
  assert.deepEqual(remoteCalls, []);
});

test("staged attachment reads reject missing files and symlink escapes without remote fallback", async () => {
  const directory = path.join(temporary, "staged-rejections");
  await mkdir(directory);
  const { port, remoteCalls, failures } = stagedReader(directory);
  const outsideDirectory = path.join(temporary, "preview-outside");
  await mkdir(outsideDirectory);
  const outside = path.join(outsideDirectory, "private.txt");
  await writeFile(outside, "Outside the staging directory");
  const linked = path.join(directory, "linked.txt");
  await symlink(outside, linked);
  await symlink(outsideDirectory, path.join(directory, "escape"));
  const folder = path.join(directory, "folder.txt");
  await mkdir(folder);
  for (const source of [linked, path.join(directory, "escape", "private.txt"), folder, path.join(directory, "missing.txt")]) {
    assert.equal(await port.readText(source), null);
    assert.equal(await port.readBytes(source), null);
  }
  assert.deepEqual(remoteCalls, []);
  assert.ok(failures.some(failure => failure.leg === "read-text"));
  assert.ok(failures.some(failure => failure.leg === "read-bytes"));
  assert.ok(failures.every(failure => Object.keys(failure).sort().join(",") === "errorClass,leg"));
});

test("staged attachment reads reject same-size changes and path replacement during a read", async context => {
  const { port, remoteCalls } = stagedReader(path.join(temporary, "staged-changes"));
  for (const operation of ["readText", "readBytes"]) {
    const source = await stage(port, "changes.txt", Buffer.from("before!"));
    const probe = await open(source, "r");
    const prototype = Object.getPrototypeOf(probe);
    const read = prototype.read;
    await probe.close();
    let changed = false;
    context.mock.method(prototype, "read", async function (...args) {
      const result = await read.apply(this, args);
      if (!changed) {
        changed = true;
        if (operation === "readBytes") await rename(source, `${source}.previous`);
        await writeFile(source, "after!!");
      }
      return result;
    });
    try {
      assert.equal(await port[operation](source), null);
      assert.equal(changed, true);
    } finally { context.mock.restoreAll(); }
  }
  assert.deepEqual(remoteCalls, []);
});

test("non-staged attachment reads preserve remote results and byte type gates", async () => {
  const calls = [];
  const remoteText = { kind: "text", text: "remote preview", truncated: false, bytes: 14 };
  const contents = Buffer.from("data");
  const { port } = stagedReader(path.join(temporary, "unused-staging"), { legs: {
    readAttachmentText: async request => { calls.push(["text", request]); return remoteText; },
    readAttachmentChunk: async request => { calls.push(["bytes", request]); return { totalSize: contents.length, bytesBase64: request.length === 0 ? "" : contents.toString("base64") }; },
  } });
  assert.equal(await port.readText("/remote/attachment.txt"), remoteText);
  assert.deepEqual(await port.readBytes("/remote/attachment.pdf", 4), { kind: "bytes", bytes: new Uint8Array(contents) });
  assert.equal(await port.readBytes("/remote/attachment.bin"), null);
  assert.deepEqual(calls.map(([leg]) => leg), ["text", "bytes", "bytes"]);
  assert.deepEqual(calls[1][1], { path: "/remote/attachment.pdf", offset: 0, length: 0 });
});
