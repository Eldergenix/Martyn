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

async function setup(t, allow, fail = false, values = [2, 4, 6]) {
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
    assert.ok(prompt.detail.includes(values.join(", ")));
    assert.match(prompt.detail, /internet access will be disabled/);
    assert.equal(prompt.scope, undefined);
    return allow;
  };
  const e2b = {
    blocksInternet: true,
    async create(key, { internet, onAllocated }) {
      assert.equal(key.secret, "test-only");
      assert.equal(internet, false);
      events.push("create");
      if (fail === "start") { onAllocated("example"); throw new Error("not ready"); }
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
  return { run: (sample = values) => tools.call("sandbox_statistics", {provider:"e2b",values:sample}), events };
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

test("failed readiness after allocation still releases compute", async t => {
  const { run, events } = await setup(t, true, "start");
  assert.match(await run(), /failed/);
  assert.deepEqual(events, ["approval", "read", "create", "delete"]);
});

test("tiny observations keep their population standard deviation", async t => {
  const { run } = await setup(t, true, false, [1e-200, 2e-200]);
  const result = JSON.parse(await run());
  assert.ok(Math.abs(result.populationStdDev / 5e-201 - 1) < 1e-10);
});

for (const provider of ["daytona", "deepinfra"]) {
  test(provider + " releases the allocated sandbox if startup fails", async t => {
    const folder = await mkdtemp(join(tmpdir(), "martyn-startup-"));
    t.after(() => rm(folder, { recursive: true, force: true }));
    await mkdir(join(folder, "sandbox-keys"));
    await writeFile(join(folder, "sandbox-keys", provider + ".enc"), "opaque");
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, init) => {
      calls.push([init.method || "GET", new URL(url).pathname.split("/").at(-1)]);
      if (init.method === "POST") return Response.json({ id: "example", sandbox_id: "example" });
      if (init.method === "DELETE") return new Response(null, {status: 204});
      return new Response(null, {status: 503});
    });
    const vault = { decryptStringAsync: async () => ({ result: JSON.stringify({ secret: "test-only" }) }) };
    const tools = analysisTools({ folder, vault, confirm: async () => true, agent: "test" });
    assert.match(await tools.call("sandbox_statistics", { provider, values: [1, 2] }), /failed/);
    assert.deepEqual(calls.slice(1), [["GET", "example"], ["DELETE", "example"]]);
  });
}
