import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { bundledSkill, packId, parseStore, standalone } from "../frontend/src/bounty/extensions/skills.ts";
import { findSkill } from "../source/electron-main/nullwright/skillSearch.ts";

const commands = ["find-skills", "agent-browser", "data-designer", "rag-blueprint", "nemo-retriever",
  "nemo-rl-session-memory", "nvidia-skill-finder"];
const packs = commands.map(name => bundledSkill(readFileSync(
  new URL("../frontend/src/bounty/extensions/library/" + name + "/SKILL.md", import.meta.url), "utf8")));

test("a new library offers the seven instruction packs without enabling unrelated plugins", () => {
  const library = parseStore(null, packs);
  const enabled = library.packs.filter(pack => library.enabled.includes(packId(pack)));
  assert.deepEqual(enabled.flatMap(p => p.skills.map(s => s.name)), commands);
  assert.throws(() => standalone("find_skill", "", "test"), /built-in/);
});

test("upgrading preserves local packs, disabled overrides and earlier plugin choices", () => {
  const local = standalone("data-designer", "Mine", "Design for my application.");
  const old = { packs: [local], enabled: ["plugin:reading"] };
  const library = parseStore(JSON.stringify(old), packs);
  assert.deepEqual(library.packs.filter(p => p.name === local.name), [local]);
  assert.ok(!library.enabled.includes(packId(local)));
  assert.ok(library.enabled.includes("plugin:reading"));
  assert.ok(library.enabled.includes("skill:find-skills"));
  const after = parseStore(JSON.stringify({ ...old, defaults: packs.map(packId),
    enabled: library.enabled.filter(id => id !== "skill:find-skills") }), packs);
  assert.ok(!after.enabled.includes("skill:find-skills"));
  assert.ok(after.enabled.includes("skill:rag-blueprint"));
});

test("catalog lookup sends only a quoted search term to skills.sh and returns bounded, canonical links", async t => {
  const match = { name: "RAG", skillId: "rag-blueprint", source: "nvidia/skills", installs: 50 };
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.origin + url.pathname, "https://skills.sh/api/search");
    assert.deepEqual([...url.searchParams], [["q", "rag & charts"]]);
    assert.equal(options.redirect, "error");
    assert.equal(options.body, undefined);
    return Response.json({ skills: [null, { ...match, source: "../../other" },
      { ...match, skillId: "other?query" }, match, match,
      ...Array.from({ length: 30 }, (_, i) => ({ name: "other-" + i, source: "example/repo", installs: 4 }))] });
  });
  const rows = await findSkill(" rag & charts ");
  assert.equal(rows.length, 12);
  assert.deepEqual(rows[0], { name: "rag-blueprint", source: match.source, installs: 50,
    url: "https://skills.sh/nvidia/skills/rag-blueprint" });
  assert.equal(rows[1].name, "other-0");
  assert.equal(fetch.mock.callCount(), 1);
});

test("invalid terms never leave the device and catalog errors are distinct from empty results", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429 }));
  for (const invalid of ["", "   ", "one\nline", "x".repeat(121), {}]) {
    await assert.rejects(findSkill(invalid), /120 characters/);
  }
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(findSkill("writing"), /HTTP 429/);
  fetch.mock.mockImplementation(async () => Response.json({ skills: [] }));
  assert.deepEqual(await findSkill("writing"), []);
});

test("The bundled security-scan skill carries the rules against running a target's files", () => {
  // The pack is internal to skills.ts, so check its source: the rules are appended to its instructions.
  const source = readFileSync("frontend/src/bounty/extensions/skills.ts", "utf8");
  const pack = source.slice(source.indexOf("const scanSkill"), source.indexOf("const plugins"));
  assert.match(pack, /Never run, deserialize, import, install or check out anything the target supplied/);
});
