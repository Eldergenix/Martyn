import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { link, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { build } from "esbuild";
import { create } from "tar";

const bundle = await build({ entryPoints: ["source/electron-main/nullwright/agentLibrary.ts"],
  platform: "node", bundle: true, write: false, format: "esm" });
const { AgentLibrary } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

async function fixture(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), "martyn-library-")));
  t.after(() => rm(base, { recursive: true, force: true }));
  const home = join(base, "home"), project = join(base, "project"), app = join(base, "app");
  async function write(file, text) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }
  return { base, home, project, app, write, library: new AgentLibrary(app, project, home) };
}

test("user, project, and installed plugin documents stay separate and cannot escape the selected skill", async t => {
  const { library, home, project, write, app } = await fixture(t);
  const folder = join(project, ".claude/skills/review");
  await write(join(home, ".claude/skills/review/SKILL.md"), "User instructions");
  await write(join(folder, "SKILL.md"), "---\ndescription: >-\n  Check the\n  result\nhooks: {}\n---\nProject instructions");
  await write(join(folder, "references/steps.md"), "Detailed steps");
  await write(join(folder, "scripts/run.js"), "throw Error('unexpected execution')");
  await write(join(project, ".claude/skills/private/SKILL.md"), "---\nuser-invocable: false\n---\nHidden");
  await write(join(project, ".claude/skills/invalid/SKILL.md"), "---\nname: !!js/function 'function () {}'\n---\nIgnored");
  const cache = join(home, ".claude/plugins/cache/market/fixture/1.0");
  await write(join(cache, "commands/explain.md"), "Summarize the result");
  await write(join(cache, "agents/editor.md"), "Edit draft");
  await write(join(cache, "hooks/hooks.json"), "not executed");
  await write(join(home, ".claude/plugins/installed_plugins.json"), JSON.stringify({ plugins: {
    "fixture@market": [{ scope: "user", version: "1.0", installPath: cache }],
    "outside@market": [{ scope: "user", installPath: join(home, ".claude") }],
  } }));
  const result = await library.list();
  assert.deepEqual(result.items.map(i => i.name), ["fixture:editor", "fixture:explain", "review", "review"]);
  assert.deepEqual(result.plugins.map(p => [p.name, p.items, p.components]), [["fixture", 2, ["Hooks"]]]);
  const skill = result.items.find(i => i.source === "Claude · project");
  assert.equal(skill.description, "Check the result");
  assert.deepEqual(skill.references, ["references/steps.md"]);
  assert.equal(await library.read(skill.id), "Project instructions");
  assert.equal(await library.read(skill.id, "references/steps.md"), "Detailed steps");
  await assert.rejects(library.read(skill.id, "../private/SKILL.md"), /listed/);
  await assert.rejects(new AgentLibrary(app, undefined, home).read(skill.id), /Refresh/);
  await write(join(folder, "SKILL.md"), "Changed after the user selected it");
  await assert.rejects(library.read(skill.id), /changed/);
});

test("a reference swapped for an outside link is rejected, while explicit Claude user skill links work", {
  skip: process.platform === "win32" && "requires unprivileged symlinks",
}, async t => {
  const { library, project, home, write } = await fixture(t);
  const allowed = join(home, ".agents/skills/linked");
  await write(join(allowed, "SKILL.md"), "Installed skill");
  await mkdir(join(home, ".claude/skills"), { recursive: true });
  await symlink(allowed, join(home, ".claude/skills/linked"));
  const folder = join(project, ".claude/skills/example");
  await write(join(folder, "SKILL.md"), "Example");
  await write(join(folder, "guide.md"), "Guide");
  await symlink(allowed, join(project, ".claude/skills/escape"));
  const { items } = await library.list();
  assert.deepEqual(items.map(i => i.name), ["example", "linked"]);
  await rm(join(folder, "guide.md"));
  await symlink(join(allowed, "SKILL.md"), join(folder, "guide.md"));
  await assert.rejects(library.read(items[0].id, "guide.md"), /unavailable/);
});

test("a local skill exposes only its own supported scripts and rejects changed files and links", async t => {
  const { library, project, write } = await fixture(t);
  const folder = join(project, ".agents/skills/colors");
  const bytes = Buffer.from("print('café')\r\n");
  await write(join(folder, "SKILL.md"), "Choose a palette.");
  await write(join(folder, "scripts/color.py"), bytes);
  await write(join(folder, "scripts/util/parse.cjs"), "module.exports = {}");
  await write(join(folder, "scripts/format.mjs"), "export default 1");
  await write(join(folder, "scripts/out.js"), "process.exit(1)");
  await write(join(folder, "scripts/hooks/install.sh"), "exit 1");
  await write(join(folder, "hooks/install.sh"), "exit 1");
  await write(join(folder, "scripts/not-a-script.exe"), "unused");
  await write(join(folder, "scripts/too-large.py"), Buffer.alloc(512 * 1024 + 1, "a"));
  await write(join(folder, "scripts/binary.sh"), Buffer.from([0, 255]));
  await link(join(folder, "hooks/install.sh"), join(folder, "scripts/link.sh"));
  const [item] = (await library.list()).items;
  assert.deepEqual(item.scripts, ["scripts/color.py", "scripts/format.mjs", "scripts/out.js", "scripts/util/parse.cjs"]);
  assert.deepEqual(await library.script(item.id, "scripts/color.py"), bytes);
  await assert.rejects(library.read(item.id, "scripts/color.py"), /listed reference/);
  await assert.rejects(library.script(item.id, "scripts/../hooks/install.sh"), /listed skill script/);
  await write(join(folder, "scripts/color.py"), "Changed after selection");
  await assert.rejects(library.script(item.id, "scripts/color.py"), /changed/);
  if (process.platform !== "win32") {
    await rm(join(folder, "scripts/out.js"));
    await write(join(project, "outside.js"), "process.exit(1)");
    await symlink(join(project, "outside.js"), join(folder, "scripts/out.js"));
    await assert.rejects(library.script(item.id, "scripts/out.js"), /unavailable/);
  }
  await write(join(folder, "SKILL.md"), "Changed instructions");
  await assert.rejects(library.script(item.id, "scripts/format.mjs"), /Instruction changed/);
});

test("a pinned text-only catalog stays intact when scripts are acquired separately and reopened offline", async t => {
  const { library, app, home, project, write, base } = await fixture(t);
  const requests = [];
  t.mock.method(https, "get", (url, options, resolve) => {
    const request = new EventEmitter();
    requests.push(url);
    const prefix = "superpowers-" + url.split("/").at(-1);
    (async () => {
      const folder = join(base, prefix);
      await write(join(folder, "skills/demo/SKILL.md"), "---\nname: demo\n---\nA static instruction");
      await write(join(folder, "skills/demo/scripts/run.sh"), "exit 1");
      await write(join(folder, "hooks/hooks.json"), '{"command":"exit 1"}');
      await write(join(folder, "LICENSE"), "Test notice");
      const archive = create({ cwd: base, gzip: true }, [prefix]);
      resolve(Object.assign(Readable.from(archive), { statusCode: 200 }));
    })().catch(error => request.emit("error", error));
    return request;
  });
  await assert.rejects(library.install("other/unlisted"), /listed/);
  await assert.rejects(library.install("anthropics/claude-plugins-official", "../other"), /pinned/);
  assert.equal(requests.length, 0);
  const result = await library.install("obra/superpowers");
  assert.match(requests[0], /^https:\/\/codeload\.github\.com\/obra\/superpowers\/tar\.gz\/[0-9a-f]{40}$/);
  const restart = new AgentLibrary(app, project, home);
  const reopened = await restart.install("obra/superpowers");
  assert.equal(requests.length, 1);
  assert.deepEqual(reopened, result);
  assert.equal(reopened.items[0].name, "superpowers:demo");
  assert.equal(await restart.read(reopened.items[0].id), "A static instruction");
  assert.ok(reopened.plugins[0].components.includes("Hooks"));
  const folder = join(app, "agent-library", (await readdir(join(app, "agent-library")))[0]);
  assert.equal(await readFile(join(folder, "LICENSE"), "utf8"), "Test notice");
  assert.equal(await readFile(join(folder, "hooks/hooks.json"), "utf8"), "");
  await assert.rejects(readFile(join(folder, "skills/demo/scripts/run.sh")), { code: "ENOENT" });
  const signal = new AbortController().signal, id = reopened.items[0].id;
  assert.equal(reopened.items[0].scripts, undefined);
  await assert.rejects(restart.loadScripts(id, async () => false, signal), /declined/);
  assert.equal(requests.length, 1);
  const extended = await restart.loadScripts(id, async approval => approval.label === "Download scripts", signal);
  assert.deepEqual(extended.scripts, ["scripts/run.sh"]);
  assert.equal(extended.id, id);
  assert.equal(requests[1], requests[0]);
  await assert.rejects(readFile(join(folder, "skills/demo/scripts/run.sh")), { code: "ENOENT" });
  const offline = new AgentLibrary(app, project, home);
  assert.deepEqual(await offline.script(id, "scripts/run.sh"), Buffer.from("exit 1"));
  assert.equal(requests.length, 2);
});

function publicGet(t, read) {
  const request = t.mock.method(https, "request", (url, options, resolve) => {
    assert.equal(options.method, "GET");
    const req = new EventEmitter();
    req.end = () => resolve(Object.assign(Readable.from([Buffer.from(read(url))]), { statusCode: 200 }));
    return req;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return request;
}

test("an approved skill name installs one pinned document and its references, then reopens offline by name or URL", async t => {
  const { base, app, project, home, write, library } = await fixture(t);
  const signal = new AbortController().signal;
  const sha = "9".repeat(40), root = "playbooks-" + sha;
  const folder = join(base, root, "skills/.curated/editor");
  await write(join(folder, "SKILL.md"), "---\nname: copy-editor\n---\nCheck the phrasing.");
  await write(join(folder, "references/rules.md"), "Use plain words.");
  await write(join(folder, "scripts/setup.sh"), "exit 1");
  await write(join(folder, "hooks/setup.sh"), "exit 2");
  await write(join(folder, "scripts/skip.ps1"), "exit 3");
  await write(join(folder, "other/SKILL.md"), "Another skill.");
  await write(join(folder, "other/details.md"), "Unrelated reference.");
  await write(join(folder, "other/scripts/setup.sh"), "exit 4");
  await write(join(base, root, "skills/another/SKILL.md"), "Unrelated skill.");
  const search = t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url.href, "https://skills.sh/api/search?q=copy-editor");
    return Response.json({ skills: [{ skillId: "copy-editor", source: "example/playbooks", installs: 9 }] });
  });
  const revision = publicGet(t, url => {
    assert.equal(url.href, "https://api.github.com/repos/example/playbooks/commits/HEAD");
    return sha;
  });
  const archive = t.mock.method(https, "get", (url, options, resolve) => {
    assert.equal(url, "https://codeload.github.com/example/playbooks/tar.gz/" + sha);
    resolve(Object.assign(Readable.from(create({ cwd: base, gzip: true }, [root])), { statusCode: 200 }));
    return new EventEmitter();
  });
  const questions = [];
  const confirm = async question => { questions.push(question); return true; };
  const item = await library.useSkill("copy-editor", confirm, signal);
  assert.deepEqual(questions.map(q => q.label), ["Search", "Install and use"]);
  assert.match(questions[1].detail, /example\/playbooks/);
  assert.equal(item.revision, sha);
  assert.equal(await library.read(item.id), "Check the phrasing.");
  assert.deepEqual(item.references, ["references/rules.md"]);
  assert.deepEqual(item.scripts, ["scripts/setup.sh"]);
  assert.deepEqual(await library.script(item.id, "scripts/setup.sh"), Buffer.from("exit 1"));
  const restart = new AgentLibrary(app, project, home);
  assert.deepEqual((await restart.list()).items, [item]);
  assert.deepEqual(await restart.useSkill("copy-editor", confirm, signal), item);
  assert.deepEqual(await restart.useSkill("https://skills.sh/example/playbooks/copy-editor", confirm, signal), item);
  assert.deepEqual(await restart.useSkill("example/playbooks@copy-editor", confirm, signal), item);
  assert.equal(await restart.read(item.id, "references/rules.md"), "Use plain words.");
  assert.deepEqual([search, revision, archive].map(mock => mock.mock.callCount()), [1, 1, 1]);
  // A profile created by the old importer contains the same text and SHA but no script inventory.
  const storage = join(app, "agent-library", (await readdir(join(app, "agent-library")))[0]);
  await write(join(storage, "origin.json"), JSON.stringify({ source: item.source, name: item.name, revision: sha }));
  await rm(join(storage, "skills/copy-editor/scripts"), { recursive: true });
  const legacy = new AgentLibrary(app, project, home);
  const old = await legacy.useSkill("copy-editor", confirm, signal);
  assert.equal(old.scripts, undefined);
  assert.equal(archive.mock.callCount(), 1);
  assert.deepEqual((await legacy.loadScripts(old.id, confirm, signal)).scripts, ["scripts/setup.sh"]);
  assert.deepEqual([revision, archive].map(mock => mock.mock.callCount()), [1, 2]);
  const repo = "https://github.com/example/playbooks";
  await assert.rejects(restart.useSkill(repo, confirm, signal), /Choose a skill/);
  const selected = await restart.useSkill(repo, confirm, signal, "another");
  assert.equal(await restart.read(selected.id), "Unrelated skill.");
  const exact = await restart.useSkill(repo + "/blob/" + sha + "/skills/.curated/editor/SKILL.md", confirm, signal);
  assert.equal(exact.name, "copy-editor");
  const directory = await restart.useSkill(repo + "/tree/" + sha + "/skills/.curated/editor/", confirm, signal);
  assert.deepEqual(directory.references, ["references/rules.md"]);
});

test("declines, ambiguous names and unsafe sources cannot trigger a download or override a local skill", async t => {
  const { library, home, project, write } = await fixture(t);
  const signal = new AbortController().signal;
  const yes = async () => true, no = async () => false;
  const search = t.mock.method(globalThis, "fetch", async () => Response.json({ skills:
    ["one/tools", "two/tools"].map(source => ({ source, skillId: "planner", installs: 1 })) }));
  const request = publicGet(t, () => "---\nname: planner\n---\nPlan the work.");
  await write(join(home, ".agents/skills/local/SKILL.md"), "User skill");
  const local = await library.useSkill("local", yes, signal);
  assert.equal(await library.read(local.id), "User skill");
  await write(join(project, ".agents/skills/local/SKILL.md"), "Project skill");
  await assert.rejects(library.useSkill("local", yes, signal), /installed skill/);
  await assert.rejects(library.useSkill(local.id, no, signal), /declined/);
  await assert.rejects(library.useSkill("planner", no, signal), /declined/);
  assert.equal(search.mock.callCount(), 0);
  await assert.rejects(library.useSkill("planner", yes, signal), /one\/tools.*\n.*two\/tools/);
  const url = "https://docs.example.org/planner/SKILL.md";
  for (const source of [url + "?token=private", "https://example.org/file.js", "http://127.0.0.1/a/SKILL.md",
    "https://github.com/project", "https://user:password@example.org/SKILL.md"])
    await assert.rejects(library.useSkill(source, yes, signal));
  await assert.rejects(library.useSkill(url, no, signal), /declined/);
  const stop = new AbortController();
  await assert.rejects(library.useSkill(url, async () => { stop.abort(); return true; }, stop.signal), { name: "AbortError" });
  assert.equal(request.mock.callCount(), 0);
  const installed = await library.useSkill(url, yes, signal);
  assert.equal(await library.read(installed.id), "Plan the work.");
  assert.equal(request.mock.callCount(), 1);
});
