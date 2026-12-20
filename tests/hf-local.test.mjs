import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, truncate } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({ entryPoints: ["source/electron-main/nullwright/hfLocal.ts"], platform: "node", bundle: true, format: "esm", write: false });
const { HubModels, managedModels, weightBundles } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const source = "sample/Model-GGUF", revision = "d".repeat(40), file = "Model-Q4_K_M.gguf";
const payload = Buffer.from("GGUFtest data");
const weight = (rfilename, size = payload.length) => ({ rfilename, size, lfs: { sha256: createHash("sha256").update(payload).digest("hex") } });
const spec = { memoryGB: 36, platform: "darwin", arch: "arm64", freeDiskGB: 45 };
const metadata = (siblings = [weight(file)]) => Response.json({ id: source, sha: revision, siblings });
const request = { repo: source, revision, source, file };
async function setup(t, system = () => spec) {
  const root = await mkdtemp(join(tmpdir(), "martyn-gguf-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, models: new HubModels(root, system, async () => "test-token", () => true) };
}

test("excludes auxiliary weights, path traversal and missing shards, and budgets the whole split model", () => {
  const bundles = weightBundles(["mmproj-model.gguf", "Model-LoRA.gguf", "imatrix.gguf", "../escape.gguf",
    "a-00001-of-00002.gguf", "q/b-00002-of-00002.gguf", "q/b-00001-of-00002.gguf", file].map(f => weight(f)));
  assert.deepEqual(bundles.map(b => b.bytes), [payload.length, 2 * payload.length]);
  assert.equal(bundles[1].files[0].path, "q/b-00001-of-00002.gguf");
  assert.equal(weightBundles([weight("Model-BF16-Q4_K_M.gguf")])[0].quant, "Q4_K_M");
});

test("selects smaller fitting weights and rechecks disk before any download", async t => {
  let freeDiskGB = 45;
  const { models } = await setup(t, () => ({ ...spec, freeDiskGB }));
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url, "https://huggingface.co/api/models/" + source + "?blobs=true");
    return metadata([weight(file, 16_935_316_192), weight("Model-Q8_0.gguf", 29_612_982_752)]);
  });
  await assert.rejects(models.inspect("https://example.com/" + source), /owner\/model/);
  const plan = await models.inspect("https://huggingface.co/" + source);
  assert.equal(plan.choices[0].reason, undefined);
  assert.match(plan.choices[1].reason, /memory/);
  freeDiskGB = 8;
  await assert.rejects(models.install(request, () => {}), /free space/);
});

test("resumes an interrupted transfer without exposing credentials to storage, and only discovers complete weights", async t => {
  const { models, root } = await setup(t);
  const ranges = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (String(url).includes("/api/models/")) return metadata();
    if (String(url).includes("/resolve/")) {
      assert.equal(url, "https://huggingface.co/" + source + "/resolve/" + revision + "/" + file);
      assert.equal(options.headers.Authorization, "Bearer test-token");
      return new Response(null, { status: 302, headers: { location: "https://cas-bridge.xethub.hf.co/model" } });
    }
    assert.equal(options.headers.Authorization, undefined);
    assert.deepEqual(managedModels(root), []);
    ranges.push(options.headers.Range);
    // Several short responses still make progress. A retry must use the next offset.
    const start = (ranges.length - 1) * 3;
    return start === 0 ? new Response(payload.subarray(0, 3)) : new Response(payload.subarray(start, start + 3), {
      status: 206, headers: { "content-range": "bytes " + start + "-" + (payload.length - 1) + "/" + payload.length },
    });
  });
  await models.install(request, () => {});
  assert.deepEqual(ranges, [undefined, "bytes=3-", "bytes=6-", "bytes=9-", "bytes=12-"]);
  const [installed] = managedModels(root);
  assert.equal(installed.id, source);
  assert.equal(installed.context, 8192);
  await truncate(installed.path, 3);
  assert.deepEqual(managedModels(root), []);
});

test("rejects revision changes and corrupt files before the model can appear in the picker", async t => {
  const { root, models } = await setup(t);
  t.mock.method(globalThis, "fetch", async url => String(url).includes("/api/models/") ? metadata() : new Response(Buffer.alloc(payload.length)));
  await assert.rejects(models.install({ ...request, revision: "c".repeat(40) }, () => {}), /changed/);
  await assert.rejects(models.install(request, () => {}), /did not match/);
  assert.deepEqual(managedModels(root), []);
});

test("search follows the Hub cursor, keeps other tasks visible and recomputes fit when storage or revisions change", async t => {
  let freeDiskGB = 45, sha = revision, reads = 0;
  const { models } = await setup(t, () => ({ ...spec, freeDiskGB }));
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const u = new URL(url);
    assert.equal(u.origin, "https://huggingface.co");
    assert.equal(options.headers.Authorization, "Bearer test-token");
    if (u.pathname === "/api/models") {
      assert.equal(u.searchParams.get("search"), "Model & more");
      assert.equal(u.searchParams.get("sort"), "createdAt");
      if (u.searchParams.has("cursor")) {
        assert.equal(u.searchParams.get("cursor"), "next+/=");
        return Response.json([{ id: "sample/Image", pipeline_tag: "text-to-image", sha }]);
      }
      return Response.json([{ id: source, sha }], { headers: { Link: '<https://huggingface.co/api/models?cursor=next%2B%2F%3D>; rel="next"' } });
    }
    assert.equal(u.pathname, "/api/models/" + source);
    reads++;
    return Response.json({ id: source, sha, siblings: [weight(file, sha === revision ? 9e9 : 50e9)] });
  });
  const input = { query: "Model & more", sort: "createdAt" };
  const first = await models.search(input);
  assert.equal(first.rows[0].plan.choices[0].reason, undefined);
  const next = await models.search({ ...input, cursor: first.cursor });
  assert.equal(next.rows[0].repo, "sample/Image");
  assert.match(next.rows[0].plan.reason, /GGUF/);
  freeDiskGB = 5;
  assert.match((await models.search(input)).rows[0].plan.choices[0].reason, /free space/);
  assert.equal(reads, 1);
  sha = "a".repeat(40);
  assert.match((await models.search(input)).rows[0].plan.choices[0].reason, /memory/);
});

test("a superseded search stops and a failed size lookup never reports an incompatible model", async t => {
  const { models } = await setup(t);
  const started = Promise.withResolvers();
  t.mock.method(globalThis, "fetch", async (url, { signal }) => {
    if (new URL(url).searchParams.get("search") === "old") {
      started.resolve();
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    }
    if (new URL(url).pathname === "/api/models") return Response.json([{ id: source, sha: revision }]);
    return new Response(null, { status: 503 });
  });
  const pending = assert.rejects(models.search({ query: "old", sort: "downloads" }));
  await started.promise;
  const results = await models.search({ query: "new", sort: "createdAt" });
  await pending;
  assert.match(results.rows[0].error, /503/);
  assert.equal(results.rows[0].plan, undefined);
});
