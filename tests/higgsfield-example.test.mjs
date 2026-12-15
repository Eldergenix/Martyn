import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import { build } from "esbuild";

const execute = promisify(execFile);

async function fixture(t, status) {
  const folder = await mkdtemp(path.join(os.tmpdir(), "praxa-hf-example-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const output = path.join(folder, "examples/higgsfield/index.mjs");
  const calls = path.join(folder, "submissions.txt");
  await build({
    entryPoints: ["examples/higgsfield/index.ts"], outfile: output,
    bundle: true, format: "esm", platform: "node", target: "node22",
    plugins: [{ name: "isolated-higgsfield-example", setup(builder) {
      builder.onResolve({ filter: /^@higgsfield\/client\/v2$/ }, () => ({ path: "sdk", namespace: "fixture" }));
      builder.onResolve({ filter: /higgsfield-credentials\.ts$/ }, () => ({ path: "credentials", namespace: "fixture" }));
      builder.onResolve({ filter: /^node:timers\/promises$/ }, () => ({ path: "timer", namespace: "fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path: name }) => ({ loader: "js", contents: name === "credentials"
        ? 'export function readHiggsfieldCredentials() { return "fixture-id:fixture-secret"; }'
        : name === "timer" ? 'export async function setTimeout() {}'
          : `
            import assert from "node:assert/strict";
            import { appendFileSync } from "node:fs";
            globalThis.fetch = async (url, options) => {
              assert.equal(url, "https://api.higgsfield.ai/requests/fixture-request/status");
              assert.equal(options.headers.Authorization, "Key fixture-id:fixture-secret");
              return Response.json({ request_id: "fixture-request", status: ${JSON.stringify(status)},
                video: { url: "https://media.example.com/sunset.mp4" } });
            };
            export function createHiggsfieldClient(options) {
              assert.equal(options.maxRetries, 0);
              assert.ok(options.headers["Idempotency-Key"]);
              return { async subscribe(model, options) {
                assert.equal(model, "bytedance/seedance-2.5/text-to-video");
                assert.deepEqual(options.input, { prompt: "A cinematic scene at sunset", duration: 5, resolution: "720p", aspect_ratio: "16:9" });
                appendFileSync(${JSON.stringify(calls)}, "submitted\\n");
                return { request_id: "fixture-request", status: "queued" };
              } };
            }
          ` }));
    } }],
  });
  async function run() {
    try { return { ...await execute(process.execPath, [output]), code: 0 }; }
    catch (error) { return { stdout: error.stdout, stderr: error.stderr, code: error.code }; }
  }
  return { run, calls, receipt: path.join(folder, ".cache/higgsfield-example/request.json") };
}

test("SDK example prints only a completed video URL and reuses its saved result without another charge", async t => {
  const f = await fixture(t, "completed");
  const first = await f.run(), second = await f.run();
  assert.equal(first.code, 0);
  assert.equal(second.code, 0);
  assert.match(first.stdout, /https:\/\/media\.example\.com\/sunset\.mp4/);
  assert.equal(second.stdout.trim(), "https://media.example.com/sunset.mp4");
  assert.equal(await readFile(f.calls, "utf8"), "submitted\n");
  assert.equal((await readFile(f.receipt, "utf8")).includes("fixture-secret"), false);
});

for (const status of ["failed", "canceled", "nsfw"]) {
  test(`SDK example stops on ${status} without printing a video URL or automatically resubmitting`, async t => {
    const f = await fixture(t, status);
    const first = await f.run(), second = await f.run();
    assert.equal(first.code, 1);
    assert.equal(second.code, 1);
    assert.match(first.stderr, new RegExp(status));
    assert.equal(first.stdout.includes("sunset.mp4"), false);
    assert.equal(await readFile(f.calls, "utf8"), "submitted\n");
    assert.equal(first.stderr.includes("fixture-secret"), false);
  });
}
