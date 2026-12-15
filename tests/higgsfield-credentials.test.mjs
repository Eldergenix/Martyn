import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import ignore from "ignore";

test("Higgsfield runtime configuration stays out of inherited bot environments and errors", async t => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "praxa-hf-credentials-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const output = path.join(folder, "credentials.cjs");
  await build({ entryPoints: ["source/shared/node/higgsfield-credentials.ts"], outfile: output, bundle: true, platform: "node", format: "cjs", target: "node22" });
  const { readHiggsfieldCredentials } = await import(pathToFileURL(output).href);
  const file = path.join(folder, ".env.local");
  const env = { UNRELATED: "untouched" };
  assert.equal(readHiggsfieldCredentials(env, file), null);
  await writeFile(file, "HF_CREDENTIALS=fixture-id:fixture-secret\nUNRELATED=should-not-load\n");
  assert.equal(readHiggsfieldCredentials(env, file), "fixture-id:fixture-secret");
  assert.deepEqual(env, { UNRELATED: "untouched" });
  assert.equal(readHiggsfieldCredentials({ HF_CREDENTIALS: "runtime-id:runtime-secret" }, file), "runtime-id:runtime-secret");
  await writeFile(file, "HF_CREDENTIALS=malformed-fixture-secret\n");
  assert.throws(() => readHiggsfieldCredentials(env, file), error => {
    assert.equal(error.message.includes("malformed-fixture-secret"), false);
    return /key-id:key-secret/.test(error.message);
  });
  const rules = ignore().add(await readFile(".gitignore", "utf8"));
  assert.equal(rules.ignores(".env.local"), true);
});
