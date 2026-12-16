import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: ["source/electron-main/nullwright/sandboxCredentials.ts"], platform: "node",
  bundle: true, write: false, format: "esm",
});
const { sandboxKeySettings } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

function settings(t) {
  const root = mkdtempSync(join(tmpdir(), "nw-sandbox-keys-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const vault = {
    getSelectedStorageBackend: () => "gnome_libsecret",
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async () => Buffer.from("opaque"),
  };
  return { root, vault, keys: sandboxKeySettings(root, vault) };
}

test("local key settings reveal only dates, and require both parts of a Modal token", async t => {
  const { root, vault, keys } = settings(t);
  const save = { action: "save", provider: "modal", secret: "test-secret" };
  await assert.rejects(keys(save), /Enter a value/);
  await assert.rejects(keys({ ...save, provider: "../other" }), /Unknown sandbox provider/);
  await assert.rejects(keys({ ...save, provider: "constructor" }), /Unknown sandbox provider/);
  assert.deepEqual(readdirSync(root), []);
  let encrypted;
  vault.encryptStringAsync = async input => { encrypted = JSON.parse(input); return Buffer.from("sealed"); };
  const dates = await keys({ ...save, tokenId: "test-id" });
  assert.deepEqual(encrypted, { tokenId: "test-id", secret: "test-secret" });
  assert.deepEqual(Object.keys(dates), ["modal"]);
  assert.ok(Number.isFinite(dates.modal));
  assert.equal(readFileSync(join(root, "sandbox-keys", "modal.enc"), "utf8"), "sealed");
  assert.deepEqual(await sandboxKeySettings(root, vault)(), dates);
});

test("failed replacement preserves the previous key and removal affects only the chosen provider", async t => {
  const { root, vault, keys } = settings(t);
  const save = { action: "save", provider: "daytona", secret: "sample" };
  await keys(save);
  const dates = await keys({ ...save, provider: "e2b" });
  vault.isAsyncEncryptionAvailable = async () => false;
  await assert.rejects(keys({ ...save, secret: "replacement" }), /keychain/);
  vault.isAsyncEncryptionAvailable = async () => true;
  vault.encryptStringAsync = async input => { throw new Error(input); };
  await assert.rejects(keys({ ...save, secret: "replacement" }), err => !err.message.includes("replacement"));
  assert.deepEqual(await keys(), dates);
  assert.equal(readFileSync(join(root, "sandbox-keys", "daytona.enc"), "utf8"), "opaque");
  assert.deepEqual(await keys({ action: "remove", provider: "daytona" }), { e2b: dates.e2b });
  assert.deepEqual(readdirSync(join(root, "sandbox-keys")), ["e2b.enc"]);
});

test("Vercel and Cloudflare keys are checked for their format before saving", async t => {
  const { root, keys } = settings(t);
  await assert.rejects(keys({ action: "save", provider: "vercel", secret: "only-a-token" }), /TEAM_ID:PROJECT_ID:ACCESS_TOKEN/);
  await assert.rejects(keys({ action: "save", provider: "cloudflare", secret: "https://nw.example.workers.dev" }), /Worker address/);
  await assert.rejects(keys({ action: "save", provider: "cloudflare", secret: "http://nw.example.dev#" + "a".repeat(40) }), /Worker address/);
  assert.deepEqual(readdirSync(root), []);
  const dates = await keys({ action: "save", provider: "vercel", secret: "team_1:prj_2:tok" });
  assert.deepEqual(Object.keys(dates), ["vercel"]);
  await keys({ action: "save", provider: "cloudflare", secret: "https://nw.example.workers.dev#" + "a".repeat(40) });
});
