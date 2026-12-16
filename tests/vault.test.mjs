import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readLocalDocuments, readRepository } from "../source/electron-main/nullwright/vault.ts";
import { linkIndex } from "../frontend/src/bounty/vault/links.ts";
import { rankNotes, withIndexes } from "../frontend/src/bounty/vault/store.ts";

test("an Obsidian folder keeps references and ignores settings, symlinks, binary and oversized files", async t => {
  const dir = await mkdtemp(join(tmpdir(), "nw-library-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, ".obsidian"));
  await mkdir(join(dir, "wiki"));
  await writeFile(join(dir, ".obsidian/config.md"), "config");
  await writeFile(join(dir, "asset.md"), Buffer.of(0, 42));
  await writeFile(join(dir, "large.txt"), "a".repeat(512 * 1024 + 1));
  await writeFile(join(dir, "Read me.md"), "The garden grows mint.");
  await writeFile(join(dir, "wiki/Page.md"), "[parent](../Read%20me.md) [[Read me#Topic|garden]] [[Unwritten]]\n`[[Code]]`");
  await symlink(join(dir, "Read me.md"), join(dir, "Alias.md"));
  const { documents, skipped } = await readLocalDocuments([dir]);
  assert.equal(skipped, 2);
  assert.deepEqual(documents.map(d => d.path).sort(), ["Read me.md", "wiki/Page.md"]);
  assert.ok(!JSON.stringify(documents).includes(dir));
  const rows = withIndexes(documents.map(({ id, text, ...file }) => ({ id, text, file, updated: 1, title: file.path.split("/").at(-1).slice(0,-3) })));
  const links = linkIndex(rows);
  const page = rows.find(n => n.title === "Page");
  const original = rows.find(n => n.title === "Read me");
  assert.deepEqual(links.get(page.id).outgoing, [original]);
  assert.deepEqual(links.get(page.id).missing, ["Unwritten"]);
  assert.equal(links.get(original.id).incoming.length, 2);
  assert.equal(links.get(rows.find(n => n.indexOf).id).outgoing.length, 2);
  assert.ok(rankNotes(rows, "Which garden grows mint?")[0].title.endsWith("Read me.md"));
  assert.deepEqual(rankNotes(rows, "unrelated"), []);
});

test("a research question keeps the source URL and ignores overlapping filler", () => {
  const url = "https://github.com/example/notes/blob/main/finch.md";
  const matches = rankNotes([
    {title:"Research outputs", text:"Check the answer against its sources."},
    {title:"Source notes", text:"Open one note at a time."},
    {title:"Finch", file:{source:"Birds",path:"finch.md",url}, text:"West 5 and East 3."},
  ], "Finch. Which direction had the larger count and by how much? Answer in one sentence with a source number.");
  assert.deepEqual(matches,[{title:"Birds/finch.md",text:"West 5 and East 3.", url}]);
});

test("GitHub reads only public, pinned, eligible docs and never uses a returned URL", async t => {
  const sha = "a".repeat(40);
  const prefix = "https://api.github.com/repos/example/book";
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    calls.push(url);
    if (url === prefix + "/commits/HEAD") return new Response(sha);
    const file = { type: "blob", size: 4, mode: "100644", url: "https://other.invalid/" };
    if (url === prefix + "/git/trees/" + sha + "?recursive=1") return Response.json({ tree: [
      { ...file, path: "doc/Hello World.md" }, { ...file, path: ".git/config.md" },
      { ...file, path: "outside.md", mode: "120000" }, { ...file, path: "source.js" },
    ] });
    return new Response("Text");
  });
  await assert.rejects(readRepository("https://github.com.invalid/example/book"), /public repository/);
  await assert.rejects(readRepository("https://github.com/example/.."), /public repository/);
  assert.equal(calls.length, 0);
  const { documents } = await readRepository("https://github.com/example/book.git");
  assert.equal(documents.length, 1);
  assert.equal(calls.length, 3);
  assert.equal(calls[2], "https://raw.githubusercontent.com/example/book/" + sha + "/doc/Hello%20World.md");
  assert.equal(documents[0].url, "https://github.com/example/book/blob/" + sha + "/doc/Hello%20World.md");
});

test("same-name pages stay scoped to each imported folder and generated indexes keep exact paths", () => {
  const makeNote = (id, path, text, library) => ({
    id, title: path.split("/").at(-1).replace(/\.md$/, ""), file: { path, source: library, library }, text, updated: 1,
  });
  const notes = [
    makeNote("root", "README.md", "[[docs/README]]", "first"),
    makeNote("child", "docs/README.md", "[root](../README.md)", "first"),
    makeNote("other", "README.md", "Different folder", "second"),
  ];
  const links = linkIndex(withIndexes(notes));
  assert.deepEqual(links.get("index-first").outgoing.map(n => n.id).sort(), ["child", "root"]);
  assert.equal(links.get("root").outgoing[0].id, "child");
  assert.equal(links.get("child").outgoing[0].id, "root");
  assert.equal(links.get("other").incoming.length, 0);
});
