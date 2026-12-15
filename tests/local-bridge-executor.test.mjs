import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import { createPatch } from "diff";

let execute, temporary;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-local-bridge-executor-"));
  const result = await build({ entryPoints: ["source/electron-main/local-bridge/executor.ts"], bundle: true, platform: "node", format: "esm", target: "node22", write: false });
  execute = (await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`)).executeLocalBridgeAction;
});
after(async () => { await rm(temporary, { recursive: true, force: true }); });
const hash = value => createHash("sha256").update(value).digest("hex");
const base64 = value => Buffer.from(value).toString("base64");
let number = 0;
async function fixture() {
  const folder = path.join(temporary, `fixture-${++number}`), root = path.join(folder, "approved");
  await mkdir(root, { recursive: true });
  const options = { roots: [{ id: "workspace", label: "Workspace", path: root }], stateDir: path.join(folder, "state") };
  const call = (action, args, extra = {}) => execute({ action, arguments: { rootId: "workspace", ...args }, grant: { rootIds: ["workspace"] } }, { ...options, ...extra });
  return { folder, root, options, call };
}

test("file edits bind their expected content, preserve concurrent edits and apply exact unified patches", async () => {
  const f = await fixture(), original = "first line\nsecond line\n";
  const written = await f.call("files.write", { path: "project/readme.txt", contentBase64: base64(original) });
  assert.equal(written.sha256, hash(original));
  const range = await f.call("files.read", { path: "project/readme.txt", offset: 6, limit: 4 });
  assert.equal(Buffer.from(range.contentBase64, "base64").toString(), "line");
  assert.equal(range.sha256, hash(original)); assert.equal(range.eof, false);
  await assert.rejects(f.call("files.write", { path: "project/readme.txt", contentBase64: base64("unreviewed") }), error => error.code === "conflict");
  const next = "first line\nrevised line\n";
  await f.call("files.apply_patch", { path: "project/readme.txt", expectedSha256: hash(original), patch: createPatch("readme.txt", original, next) });
  assert.equal(await readFile(path.join(f.root, "project/readme.txt"), "utf8"), next);
  await assert.rejects(f.call("files.apply_patch", { path: "project/readme.txt", expectedSha256: hash(original), patch: createPatch("readme.txt", original, "other\n") }), error => error.code === "conflict");
  await writeFile(path.join(f.root, "project/readme.txt"), "human change");
  await assert.rejects(f.call("files.write", { path: "project/readme.txt", expectedSha256: hash(next), contentBase64: base64("lost change") }), error => error.code === "conflict");
  assert.equal(await readFile(path.join(f.root, "project/readme.txt"), "utf8"), "human change");
});

test("folder grants and path guards reject traversal, symbolic links, hard links and noncanonical bytes", async () => {
  const f = await fixture(), outside = path.join(f.folder, "private.txt"); await writeFile(outside, "private");
  for (const value of ["../private.txt", "/etc/passwd", "nested/../../private.txt", "nested\\private.txt", ".praxa-local-bridge-transfer-secret/file", "C:/private.txt"]) {
    await assert.rejects(f.call("files.read", { path: value }), error => error.code === "invalid_path");
  }
  await symlink(outside, path.join(f.root, "shortcut")); await link(outside, path.join(f.root, "shared"));
  for (const name of ["shortcut", "shared"]) {
    await assert.rejects(f.call("files.read", { path: name }), error => error.code === "unsafe_path");
    await assert.rejects(f.call("files.write", { path: name, expectedSha256: hash("private"), contentBase64: base64("changed") }), error => error.code === "unsafe_path");
  }
  await symlink(f.folder, path.join(f.root, "directory"));
  await assert.rejects(f.call("files.write", { path: "directory/private.txt", contentBase64: base64("changed") }), error => error.code === "unsafe_path");
  await assert.rejects(execute({ action: "files.read", arguments: { rootId: "workspace", path: "shared" }, grant: { rootIds: [] } }, f.options), error => error.code === "root_denied");
  await assert.rejects(f.call("files.write", { path: "malformed", contentBase64: "aGVsbG8" }), error => error.code === "invalid_argument");
  assert.equal(await readFile(outside, "utf8"), "private");
});

test("project transfers resume contiguous chunks and commit only fully verified content without overwriting", async () => {
  const f = await fixture(), content = Buffer.from("a project file transferred in chunks\n"), transferId = "project-transfer";
  const files = [{ path: "src/readme.txt", size: content.length, sha256: hash(content) }];
  await f.call("projects.stage", { path: "new-project", transferId, files });
  await assert.rejects(f.call("projects.commit", { transferId }), error => error.code === "conflict");
  const first = content.subarray(0, 12);
  await f.call("projects.chunk", { transferId, path: "src/readme.txt", offset: 0, contentBase64: first.toString("base64") });
  assert.equal((await f.call("projects.chunk", { transferId, path: "src/readme.txt", offset: 0, contentBase64: first.toString("base64") })).duplicate, true);
  await assert.rejects(f.call("projects.chunk", { transferId, path: "src/readme.txt", offset: 0, contentBase64: base64("wrong bytes!") }), error => error.code === "conflict");
  await assert.rejects(f.call("projects.chunk", { transferId, path: "src/readme.txt", offset: 20, contentBase64: base64("out of order") }), error => error.code === "conflict");
  await f.call("projects.chunk", { transferId, path: "src/readme.txt", offset: first.length, contentBase64: content.subarray(first.length).toString("base64") });
  assert.equal((await f.call("projects.commit", { transferId })).state, "completed");
  assert.deepEqual(await readFile(path.join(f.root, "new-project/src/readme.txt")), content);
  assert.equal((await f.call("projects.commit", { transferId })).state, "completed");
  const manifest = await f.call("projects.manifest", { path: "new-project" }); assert.deepEqual(manifest.files, files);
  await assert.rejects(f.call("projects.stage", { path: "new-project", transferId: "other-transfer", files }), error => error.code === "conflict");
  await assert.rejects(f.call("projects.stage", { path: "other-project", transferId, files }), error => error.code === "conflict");
  await assert.rejects(f.call("projects.stage", { path: "invalid", transferId: "traversal", files: [{ path: "../escape", size: 0, sha256: hash("") }] }), error => error.code === "invalid_path");
});

test("project hash mismatch and destinations created during upload preserve existing content", async () => {
  const f = await fixture();
  await f.call("projects.stage", { path: "bad-project", transferId: "bad-content", files: [{ path: "file", size: 4, sha256: hash("good") }] });
  await f.call("projects.chunk", { transferId: "bad-content", path: "file", offset: 0, contentBase64: base64("evil") });
  await assert.rejects(f.call("projects.commit", { transferId: "bad-content" }), error => error.code === "conflict");
  await f.call("projects.stage", { path: "race-project", transferId: "destination-race", files: [] });
  await mkdir(path.join(f.root, "race-project")); await writeFile(path.join(f.root, "race-project/human.txt"), "keep");
  await assert.rejects(f.call("projects.commit", { transferId: "destination-race" }), error => error.code === "conflict");
  assert.equal(await readFile(path.join(f.root, "race-project/human.txt"), "utf8"), "keep");
});

test("authorized commands use the selected initial directory with bounded output, timeout and cancellation", async () => {
  const f = await fixture();
  const command = `"${process.execPath}" -e 'process.stdout.write(process.cwd()); process.stderr.write("x".repeat(200))'`;
  const result = await f.call("commands.run", { command, maxOutputBytes: 96 });
  assert.equal(result.exitCode, 0); assert.equal(result.scope, "user_session");
  assert.equal(Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr), 96); assert.equal(result.truncated, true);
  const long = `"${process.execPath}" -e 'setTimeout(() => {}, 10000)'`;
  const timeout = await f.call("commands.run", { command: long, timeoutMs: 80 }); assert.equal(timeout.timedOut, true);
  const controller = new AbortController(), pending = f.call("commands.run", { command: long }, { signal: controller.signal });
  setTimeout(() => controller.abort(), 80);
  assert.equal((await pending).cancelled, true);
});

test("status reports sleep limitations and browser/wake adapters receive only the admitted request", async () => {
  const f = await fixture(), observed = [];
  const extra = { browser: { execute: async (...args) => { observed.push(args); return { state: "ready" }; } }, wake: { execute: async (...args) => { observed.push(args); return { state: "wake_sent" }; } } };
  const status = await f.call("status", {}, extra);
  assert.equal(status.canExecuteWhileAsleep, false); assert.equal(status.browserAvailable, true);
  assert.equal(JSON.stringify(status).includes(f.root), false);
  assert.deepEqual(await f.call("browser.snapshot", { origin: "https://example.test" }, extra), { state: "ready" });
  assert.equal(observed[0][0], "browser.snapshot");
  assert.deepEqual(await f.call("wake", { targetDeviceId: "sleeping" }, extra), { state: "wake_sent" });
});
