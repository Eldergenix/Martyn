import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, readFile, readdir, readlink, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export async function readPreparedClient(filename, sourceRoot) {
  const selectionPath = path.resolve(filename), directory = path.dirname(selectionPath);
  const expectedParent = path.join(sourceRoot, ".cache/praxa-runtime-repair-20261010");
  assert(directory.startsWith(expectedParent + path.sep), "Prepared client must be in the workspace's measurement directory");
  assert.equal(await realpath(directory), directory, "Prepared client directory cannot alias another location");
  const info = await lstat(selectionPath);
  assert(info.isFile() && info.size < 16 * 1024 ** 2, "Invalid prepared client manifest");
  const bytes = await readFile(selectionPath), selection = JSON.parse(bytes);
  const sha256 = value => createHash("sha256").update(value).digest("hex");
  assert.equal(selection.schema, "praxa-recovered-client-v1");
  assert.equal(selection.sourceRoot, sourceRoot);
  assert.equal(selection.status, "prepared_only");
  assert.equal(selection.appDirectory, path.join(directory, "app"));
  const rendererHtml = fileURLToPath(selection.rendererUrl);
  assert.equal(rendererHtml, path.join(directory, "frontend/index.html"));
  for (const [base, inventory] of [[selection.appDirectory, selection.appInventory], [path.dirname(rendererHtml), selection.frontendInventory]]) {
    assert(Array.isArray(inventory.rows) && inventory.rows.length <= 30000, "Invalid client inventory");
    assert.equal(sha256(JSON.stringify(inventory.rows)), inventory.sha256, "Client inventory checksum changed");
    const expected = new Map();
    for (const row of inventory.rows) {
      assert(typeof row.path === "string" && row.path && !path.isAbsolute(row.path)
        && !row.path.split(/[\\/]/).some(part => !part || part === "." || part === ".."), "Invalid client path");
      assert(!expected.has(row.path), "Duplicate client path"); expected.set(row.path, row);
    }
    const seen = new Set();
    async function visit(relative = "") {
      const absolute = path.join(base, relative), current = await lstat(absolute);
      if (current.isDirectory()) {
        for (const child of await readdir(absolute)) await visit(path.join(relative, child));
        return;
      }
      const row = expected.get(relative);
      assert(row, `Unexpected client artifact: ${relative}`); seen.add(relative);
      if (current.isSymbolicLink()) {
        assert.equal(await readlink(absolute), row.symlink, `Changed client link: ${relative}`);
        assert((await realpath(absolute)).startsWith(base + path.sep), `External client link: ${relative}`);
      } else {
        assert(current.isFile() && /^[a-f0-9]{64}$/.test(row.sha256), `Invalid client artifact: ${relative}`);
        assert.equal(current.size, row.bytes, `Changed client size: ${relative}`);
        assert.equal(current.mode & 0o777, row.mode, `Changed client mode: ${relative}`);
        assert.equal(sha256(await readFile(absolute)), row.sha256, `Changed client bytes: ${relative}`);
      }
    }
    await visit(); assert.equal(seen.size, expected.size, "Missing client artifact");
  }
  return { selection, selectionPath, selectionSha256: sha256(bytes), appDirectory: selection.appDirectory, rendererHtml };
}
