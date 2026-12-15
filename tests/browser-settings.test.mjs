import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { build } from "esbuild";

let directory, createService;
before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "praxa-browser-settings-"));
  const output = path.join(directory, "service.mjs");
  await build({ entryPoints: ["source/electron-main/browser/browser-settings-service.ts"], outfile: output, bundle: true, format: "esm", platform: "node", external: ["electron"] });
  createService = (await import(pathToFileURL(output).href)).createBrowserSettingsService;
});
after(async () => { await rm(directory, { recursive: true, force: true }); });

function fixture(name) {
  let accountKey = "account-a";
  const calls = [];
  const deps = {
    settingsPath: path.join(directory, name, "browser-settings.json"), platform: "darwin",
    getAccountKey: async () => accountKey,
    getPermissions: () => ({ screen: "denied", microphone: "granted", accessibility: "not-determined" }),
    getSession: partition => ({ clearCache: async () => calls.push([partition, "cache"]), clearStorageData: async () => calls.push([partition, "site-data"]) }),
    openExternal: async url => calls.push(["external", url]),
  };
  return { deps, calls, service: createService(deps), setAccount: value => { accountKey = value; } };
}

test("homepage persists normalized web URLs and rejects credentials or executable protocols", async () => {
  const { service, deps } = fixture("homepage");
  assert.equal((await service.setHomePage("example.com/path")).homePageUrl, "https://example.com/path");
  assert.equal((await createService(deps).get()).homePageUrl, "https://example.com/path");
  for (const url of ["file:///etc/passwd", "javascript:alert(1)", "https://user:secret@example.com", "codex://settings"]) {
    await assert.rejects(service.setHomePage(url));
  }
  assert.equal((await service.get()).homePageUrl, "https://example.com/path");
  assert.equal((await service.setHomePage(null)).homePageUrl, null);
});

test("clearing uses only the authenticated workspace browser partition and chosen storage kind", async () => {
  const { service, calls, setAccount } = fixture("data");
  const partition = key => `persist:praxa-workspace-browser-${createHash("sha256").update(key).digest("hex")}`;
  await service.clearBrowsingData("cache");
  assert.deepEqual(calls, [[partition("account-a"), "cache"]]);
  setAccount("account-b");
  await service.clearBrowsingData("site-data");
  assert.deepEqual(calls[1], [partition("account-b"), "site-data"]);
  setAccount(null);
  await assert.rejects(service.clearBrowsingData("all"), /Sign in/);
  await assert.rejects(service.clearBrowsingData("invalid"));
  assert.equal(calls.length, 2);
});

test("permission status is read without prompting and only fixed settings destinations can open", async () => {
  const { service, calls, deps } = fixture("permissions");
  assert.equal((await service.get()).permissions.microphone, "granted");
  assert.equal(calls.length, 0);
  await service.openPermissionSettings("screen");
  assert.deepEqual(calls, [["external", "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"]]);
  await assert.rejects(service.openPermissionSettings("https://example.com"));
  await assert.rejects(createService({ ...deps, platform: "linux" }).openPermissionSettings("microphone"));
  assert.equal(calls.length, 1);
});
