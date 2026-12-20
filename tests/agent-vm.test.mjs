import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

test("coding checks cannot supply missing imports to a generated function", {
  skip: process.env.MARTYN_VM_TEST !== "1" && "Prepare the VM pool and set MARTYN_VM_TEST=1.",
}, async () => {
  const { check } = await import("../training/benchmark/sandbox.mjs");
  const task = { signature: "def parse(data):", tests: "import json\nassert parse(json.dumps(3)) == 3" };
  const source = "def parse(data):\n    return json.loads(data)";
  const signal = AbortSignal.timeout(30_000);
  const broken = await check(task, source, signal);
  assert.equal(broken.passed, false);
  assert.match(broken.stderr, /NameError: name 'json' is not defined/);
  assert.equal((await check(task, "import json\n" + source, signal)).passed, true);
});

// Only run on a prepared host. The test never downloads an image or touches a user's repo.
test("the VM pool isolates simultaneous solvers, replays a patch for a fresh check and reclaims leases", {
  skip: process.env.MARTYN_VM_TEST !== "1" && "Prepare the VM pool and set MARTYN_VM_TEST=1.",
  timeout: 60_000,
}, async t => {
  const bundle = await build({ entryPoints: ["source/electron-main/nullwright/agentVM.ts"],
    platform: "node", bundle: true, write: false, format: "esm" });
  const { openAgentVM, vmStatus, runVMHook } =
    await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
  const before = await vmStatus();
  assert.ok(before.ready, before.detail);
  assert.equal(before.busy, 0, "Use an idle pool for this exercise.");
  const root = await realpath(await mkdtemp(join(tmpdir(), "martyn-vm-repo-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root });
  git("init", "-q");
  const file = join(root, "answer.txt");
  await writeFile(file, "before\n");
  await writeFile(join(root, ".env"), "fixture\n");
  git("add", "answer.txt", ".env");
  git("-c", "user.email=fixture@example.invalid", "-c", "user.name=Fixture", "commit", "-q", "-m", "Fixture");
  const signal = AbortSignal.timeout(55_000);
  const open = async check => {
    const box = await openAgentVM(root, signal, undefined, undefined, check);
    t.after(() => box.close());
    return box;
  };
  const inspect = async box => {
    const result = await box.verify([
      'test "$(id -u)" = 65532', "test ! -e .git", "test ! -e .env", "test ! -d /Users",
      'ip route show > /tmp/routes && ip -6 route show >> /tmp/routes && test ! -s /tmp/routes', "test ! -e /sys/class/net/eth0",
      "grep -q ' / iso9660 ro' /proc/mounts", "cat /proc/sys/kernel/random/boot_id",
    ].join(" && "));
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    assert.match(result.stdout, /^[a-f0-9-]{36}\n$/);
    return result.stdout.trim();
  };
  const one = await open(false), two = await open(false);
  const ids = [await inspect(one), await inspect(two)];
  assert.equal((await vmStatus()).busy, 2);
  await assert.rejects(openAgentVM(root, AbortSignal.timeout(350)), error =>
    error.name === "AbortError" || error.name === "TimeoutError");

  assert.match(await one.readTools.call("sandbox_shell", { command: "true" }), /Only read/);
  assert.match(await one.readTools.call("grep", { pattern: "before" }), /answer.txt/);
  assert.match(await one.readTools.call("glob", { pattern: "*.txt" }), /answer.txt/);
  assert.match(await one.tools.call("sandbox_shell", { command: "echo after > answer.txt; echo private > /tmp/marker" }), /"exitCode":0/);
  assert.match(await two.readTools.call("read_file", { path: "answer.txt" }), /before/);
  assert.equal(await readFile(file, "utf8"), "before\n");
  await one.tools.call("sandbox_python", { code: "from pathlib import Path; value = Path('answer.txt').read_text()" });
  assert.match(await one.tools.call("sandbox_python", { code: "print(value)" }), /after/);
  const noisy = await one.verify("yes x | head -c 20000; echo error >&2; exit 23");
  assert.equal(noisy.exitCode, 23);
  assert.equal(noisy.truncated, true);
  assert.equal(noisy.stderr, "error\n");
  const patch = await one.diff();
  assert.match(patch, /-before\n\+after/);
  const fresh = await open(true);
  assert.equal((await vmStatus()).busy, before.capacity);
  await fresh.restore(patch);
  ids.push(await inspect(fresh));
  assert.equal(new Set(ids).size, 3);
  assert.equal(await fresh.diff(), patch);
  const result = await fresh.verify("test ! -e /tmp/marker && test \"$(cat answer.txt)\" = after && python3 -V");
  assert.equal(result.exitCode, 0, JSON.stringify(result));
  t.diagnostic("Independent Linux boot IDs " + ids.join(", ") + ". " + result.stdout.trim());
  await fresh.close();

  const hook = await runVMHook("test ! -e answer.txt && cat && exit 2", { event: "SessionStart" }, signal);
  assert.equal(hook.exitCode, 2);
  assert.deepEqual(JSON.parse(hook.stdout), { event: "SessionStart" });
  await assert.rejects(one.apply(patch, async () => false), /not applied/);
  assert.equal(await readFile(file, "utf8"), "before\n");
  await one.apply(patch, async () => true);
  assert.equal(await readFile(file, "utf8"), "after\n");
  await one.close();
  await assert.rejects(two.verify("sleep 30", AbortSignal.timeout(100)), error =>
    error.name === "AbortError" || error.name === "TimeoutError");
  assert.equal((await vmStatus()).busy, 0);
});
