import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { desktopUpdates, installerFor, selectInstaller } from "../source/electron-main/nullwright/updates.ts";

const name = "Martyn-macOS-arm64.dmg";
const url = "https://github.com/Eldergenix/Martyn/releases/download/v0.18.10/" + name;
const digest = "sha256:" + createHash("sha256").update("bytes").digest("hex");
const asset = { name, browser_download_url: url, state: "uploaded", size: 5, digest };
const release = { tag_name: "v0.18.10", assets: [asset], draft: false, prerelease: false };

test("the updater respects architecture and the Linux packaging format", () => {
  assert.equal(installerFor("darwin", "arm64"), name);
  assert.equal(installerFor("darwin", "x64"), "Martyn-macOS-x64.dmg");
  assert.equal(installerFor("linux", "x64", true), "Martyn-Linux-x64.AppImage");
  assert.equal(installerFor("linux", "x64", false), "Martyn-Linux-x64.deb");
  assert.equal(installerFor("win32", "x64"), "Martyn-Windows-x64.exe");
  assert.equal(installerFor("linux", "arm64"), undefined);
});

test("only newer stable releases with an uploaded, checksummed installer count", () => {
  assert.equal(selectInstaller(release, "0.18.9", name)?.version, "0.18.10");
  for (const current of ["0.18.10", "0.19.0", "1.0.0", "invalid"])
    assert.equal(selectInstaller(release, current, name), undefined);
  for (const patch of [{draft:true}, {prerelease:true}, {tag_name:"v1.0.0-beta"}, {assets:[]},
    {assets:[{...asset, browser_download_url:"https://example.com/" + name}]},
    {assets:[{...asset, state:"starter"}]}, {assets:[{...asset, digest:null}]}])
    assert.equal(selectInstaller({...release, ...patch}, "0.18.9", name), undefined);
});

test("duplicate clicks share a single transfer, and corrupt data never reaches the OS", async t => {
  const downloads = await mkdtemp(join(tmpdir(), "martyn-update-"));
  t.after(() => rm(downloads, {recursive:true, force:true}));
  const session = new EventEmitter();
  let transfers = 0, opened = 0;
  t.mock.method(globalThis, "fetch", async () => Response.json(release));
  session.downloadURL = target => {
    assert.equal(target, url);
    transfers++;
    const item = Object.assign(new EventEmitter(), {
      getURLChain: () => [target, "https://release-assets.githubusercontent.com/example"],
      setSavePath(path) {
        void writeFile(path, transfers === 1 ? "wrong" : "bytes").then(() => item.emit("done", {}, "completed"));
      },
    });
    session.emit("will-download", {}, item);
  };
  const updates = desktopUpdates({current:"0.18.9", name, session, downloads, progress:()=>{}, present:async () => { opened++; }});
  const version = await updates.check();
  await assert.rejects(updates.install("1.0.0"), /no longer available/);
  await assert.rejects(updates.install(version), /verification failed/);
  assert.equal(opened, 0);
  await Promise.all([updates.install(version), updates.install(version)]);
  assert.equal(transfers, 2);
  assert.equal(opened, 1);
});
