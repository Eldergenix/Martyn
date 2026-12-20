import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({ entryPoints: ["source/electron-main/nullwright/agentSandbox.ts"],
  platform: "node", bundle: true, write: false, format: "esm" });
const { openAgentSandbox, applySandboxDiff, runSandboxHook } =
  await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const image = process.env.MARTYN_SANDBOX_TEST_IMAGE;

// Explicit opt-in. Never download an image or modify the developer's repository.
test("an offline coding run isolates the checkout, restores a patch, and requires approval against unchanged files",
  { skip: !image && "Set MARTYN_SANDBOX_TEST_IMAGE to a trusted local Docker image." }, async t => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "martyn-fixture-")));
    t.after(() => rm(root, { recursive: true, force: true }));
    const git = (...args) => execFileSync("git", args, { cwd: root });
    git("init", "-q");
    const source = join(root, "sample.txt"), unrelated = join(root, "independent.txt");
    await writeFile(source, "before\n");
    await writeFile(unrelated, "committed\n");
    await writeFile(join(root, ".env"), "fixture\n");
    git("add", "sample.txt", "independent.txt", ".env");
    git("-c", "user.email=fixture@example.invalid", "-c", "user.name=Fixture", "commit", "-q", "-m", "Initial fixture");
    await writeFile(unrelated, "uncommitted\n");

    const control = new AbortController(), evidence = [];
    const box = await openAgentSandbox(root, control.signal, image, (_, result) => evidence.push(result.exitCode));
    t.after(() => box.close());
    assert.match(await box.readTools.call("read_file", { path: "independent.txt" }), /committed/);
    assert.match(await box.readTools.call("sandbox_shell", { command: "exit 1" }), /Only read/);
    const shell = await box.tools.call("sandbox_shell", { command:
      'test ! -e .git && test ! -e .env && test "$(id -u)" != 0 && test "$(wc -l < /proc/net/route)" -eq 1 && echo after > sample.txt && mkdir sub && echo new > sub/new.txt' });
    assert.match(shell, /"exitCode":0/);
    assert.equal(await readFile(source, "utf8"), "before\n");
    assert.equal((await box.verify("test -f sub/new.txt")).exitCode, 0);
    await box.tools.call("sandbox_verify", { command: "exit 7" });
    assert.deepEqual(evidence, [0, 7]);
    const py = box.tools.tools.some(tool => tool.name === "sandbox_python");
    const repl = py ? "sandbox_python" : "sandbox_javascript";
    await box.tools.call(repl, { code: py ? "val = 41" : "const val = 41" });
    assert.match(await box.tools.call(repl, { code: py ? "print(val + 1)" : "console.log(val + 1)" }), /\b42\b/);
    const patch = await box.diff();
    assert.match(patch, /-before\n\+after/);
    assert.match(patch, /\+\+\+ b\/sub\/new.txt/);
    await box.close();

    const resumed = await openAgentSandbox(root, control.signal, image);
    t.after(() => resumed.close());
    await resumed.restore(patch);
    assert.equal(await resumed.diff(), patch);
    await resumed.close();
    await assert.rejects(applySandboxDiff(root, patch, async () => false), /not applied/);
    assert.equal(await readFile(source, "utf8"), "before\n");
    await writeFile(source, "human edit\n");
    await assert.rejects(applySandboxDiff(root, patch, async () => true), /changed/);
    assert.equal(await readFile(source, "utf8"), "human edit\n");
    await writeFile(source, "before\n");
    await applySandboxDiff(root, patch, async () => true);
    assert.equal(await readFile(source, "utf8"), "after\n");
    assert.equal(await readFile(unrelated, "utf8"), "uncommitted\n");
    assert.equal(await readFile(join(root, "sub/new.txt"), "utf8"), "new\n");
    const hook = await runSandboxHook("test ! -e sample.txt && cat && exit 2", { event: "start" }, control.signal, image);
    assert.equal(hook.exitCode, 2);
    assert.deepEqual(JSON.parse(hook.stdout), { event: "start" });
  });
