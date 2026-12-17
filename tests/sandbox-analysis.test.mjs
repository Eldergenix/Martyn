import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: ["source/electron-main/nullwright/sandboxes/analysis.ts"],
  platform: "node", bundle: true, write: false, format: "esm",
});
const { analysisTools } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

async function setup(t, allow, fail = false) {
  const folder = await mkdtemp(join(tmpdir(), "martyn-analysis-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(join(folder, "sandbox-keys"));
  await writeFile(join(folder, "sandbox-keys/e2b.enc"), "opaque");
  const events = [];
  const vault = { decryptStringAsync: async () => {
    events.push("read");
    return { result: JSON.stringify({secret: "test-only"}) };
  } };
  const confirm = async prompt => {
    events.push("approval");
    assert.match(prompt.detail, /2, 4, 6/);
    assert.match(prompt.detail, /internet access will be disabled/);
    assert.equal(prompt.scope, undefined);
    return allow;
  };
  const e2b = {
    blocksInternet: true,
    async create(key, { internet }) {
      assert.equal(key.secret, "test-only");
      assert.equal(internet, false);
      events.push("create");
      return "example";
    },
    async exec(_key, id, command) {
      events.push("run");
      assert.equal(id, "example");
      if (fail) throw new Error("test-only");
      const match = /^LC_ALL=C awk '([^']+)'$/.exec(command);
      assert.ok(match);
      const stdout = execFileSync("awk", [match[1]], { encoding: "utf8", env: { PATH: process.env.PATH, LC_ALL: "C" } });
      return { exitCode: 0, stdout, stderr: "" };
    },
    async destroy(_key, id) { assert.equal(id, "example"); events.push("delete"); },
  };
  const tools = analysisTools({ folder, vault, confirm, agent: "test", table: { e2b } });
  return { run: (values = [2, 4, 6]) => tools.call("sandbox_statistics", {provider:"e2b",values}), events };
}

test("invalid numbers and declined runs never access provider credentials or compute", async t => {
  const { run, events } = await setup(t, false);
  for (const values of [[], ["text"], [Infinity], Array(101).fill(1)]) await run(values);
  assert.deepEqual(events, []);
  assert.match(await run(), /Cancelled/);
  await run();
  assert.deepEqual(events, ["approval"]);
});

test("approved calculations return the statistics and delete the sandbox", async t => {
  const { run, events } = await setup(t, true);
  const result = JSON.parse(await run());
  assert.equal(result.mean, 4);
  assert.equal(result.sum, 12);
  assert.ok(Math.abs(result.populationStdDev - Math.sqrt(8/3)) < 1e-10);
  await run();
  assert.deepEqual(events, ["approval", "read", "create", "run", "delete"]);
});

test("a failed calculation releases compute and keeps provider details private", async t => {
  const { run, events } = await setup(t, true, true);
  const result = await run();
  assert.match(result, /failed/);
  assert.doesNotMatch(result, /test-only/);
  assert.equal(events.at(-1), "delete");
});
