import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import childProcess, { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { createPackage, createPackageWithOptions } from "@electron/asar";
import { build } from "esbuild";
import { Filesystem } from "../node_modules/@electron/asar/lib/filesystem.js";
import { verifyStagedPackageIntegrity } from "../scripts/lib/asar-integrity.mjs";
import { validateRuntimeApp, windowsRuntimeIdentity } from "../scripts/lib/runtime.mjs";
import { windowsInstallerSha256 } from "../scripts/lib/config.mjs";

test("desktop output overrides cannot select dist or its parent", () => {
  const config = pathToFileURL(path.resolve(import.meta.dirname, "../scripts/lib/config.mjs")).href;
  for (const outputName of [".", "..", path.parse(process.cwd()).root]) {
    const result = spawnSync(process.execPath, ["--input-type=module", "--eval", `await import(${JSON.stringify(config)});`], {
      encoding: "utf8",
      env: { ...process.env, PRAXA_OUTPUT_APP_NAME: outputName },
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Desktop output must name an app inside dist/);
  }
});

test("Windows runtime reuse requires the pinned ASAR and an unchanged x64 executable", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "grok-windows-origin-"));
  try {
    const app = path.join(directory, "Grok Bot");
    const source = path.join(directory, "source");
    await mkdir(source);
    await writeFile(path.join(source, "package.json"), JSON.stringify({ version: "0.18.0" }));
    await mkdir(path.join(app, "resources", "app.asar.unpacked"), { recursive: true });
    const archive = path.join(app, "resources", "app.asar");
    await createPackage(source, archive);
    const executable = Buffer.alloc(256);
    executable.write("MZ");
    executable.writeUInt32LE(128, 0x3c);
    executable.write("PE\0\0", 128);
    executable.writeUInt16LE(0x8664, 132);
    await writeFile(path.join(app, "Grok Bot.exe"), executable);
    const hash = bytes => createHash("sha256").update(bytes).digest("hex");
    const asarSha256 = hash(await readFile(archive));
    await assert.rejects(windowsRuntimeIdentity(app, { expectedSha256: undefined }), /requires GROK_BOT_WINDOWS_ASAR_SHA256/);
    const origin = { schemaVersion: 1, platform: "win32", arch: "x64", version: "0.18.0",
      installerSha256: windowsInstallerSha256, asarSha256, executableSha256: hash(executable) };
    await writeFile(path.join(app, "runtime-origin.json"), JSON.stringify(origin));
    assert.equal(await validateRuntimeApp(app, { platform: "win32" }), app);
    const { executableSha256: omitted, ...incompleteOrigin } = origin;
    await writeFile(path.join(app, "runtime-origin.json"), JSON.stringify(incompleteOrigin));
    await assert.rejects(windowsRuntimeIdentity(app), /Unrecognized Windows runtime origin/);
    await writeFile(path.join(app, "runtime-origin.json"), JSON.stringify(origin));
    await assert.rejects(windowsRuntimeIdentity(app, { expectedSha256: "0".repeat(64) }), /explicit ASAR pin/);
    executable[200] = 1;
    await writeFile(path.join(app, "Grok Bot.exe"), executable);
    await assert.rejects(windowsRuntimeIdentity(app), /executable checksum mismatch/);
    executable.writeUInt16LE(0xaa64, 132);
    await writeFile(path.join(app, "Grok Bot.exe"), executable);
    await assert.rejects(windowsRuntimeIdentity(app), /Windows x64/);
    await writeFile(archive, "changed ASAR");
    await assert.rejects(windowsRuntimeIdentity(app), /app.asar checksum mismatch/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("ASAR integrity checks accept Windows archive paths and detect unpacked drift", async context => {
  const directory = await mkdtemp(path.join(tmpdir(), "grok-windows-asar-"));
  try {
    const stageRoot = path.join(directory, "source");
    const archivePath = path.join(directory, "app.asar");
    const unpackedRoot = `${archivePath}.unpacked`;
    const files = new Map([
      ["package.json", Buffer.from('{"name":"fixture"}')],
      ["dist/electron-main/main.cjs", Buffer.from("module.exports = 1;\n")],
      ["dist/deps/fixture/addon.node", Buffer.from("fixture native bytes")],
    ]);
    const before = new Map();
    for (const [relative, bytes] of files) {
      const destination = path.join(stageRoot, relative);
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, bytes);
      before.set(relative, { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
    }
    await createPackageWithOptions(stageRoot, archivePath, { unpackDir: "dist/{deps,native,node-deps}" });
    // ASAR joins its metadata paths with the host separator. Exercise the
    // Windows listing against a real archive without launching a Windows app.
    const listFiles = Filesystem.prototype.listFiles;
    context.mock.method(Filesystem.prototype, "listFiles", function (...args) {
      return listFiles.apply(this, args).map(relative => relative.replaceAll("/", "\\"));
    });
    assert.deepEqual(await verifyStagedPackageIntegrity({ stageRoot, archivePath, unpackedRoot, before }),
      { fileCount: files.size, archiveFileCount: files.size });
    await writeFile(path.join(unpackedRoot, "dist/deps/fixture/addon.node"), "changed native bytes");
    await assert.rejects(verifyStagedPackageIntegrity({ stageRoot, archivePath, unpackedRoot, before }), /unpacked-mutation/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Windows daemon probes use system PowerShell and numeric dates without PATH lookup", async context => {
  const directory = await mkdtemp(path.join(tmpdir(), "grok-windows-process-"));
  try {
    const outfile = path.join(directory, "process.cjs");
    await build({ entryPoints: [path.resolve(import.meta.dirname, "../source/electron-main/local-exec/local-exec-native.ts")],
      outfile, bundle: true, platform: "node", format: "cjs", logLevel: "silent" });
    const { parseWindowsProcessIdentity, readProcessIdentity, readProcessCommand } = (await import(pathToFileURL(outfile).href)).default;
    const command = '"C:\\Program Files\\Grok Bot\\Grok Bot.exe" daemon.cjs';
    assert.deepEqual(parseWindowsProcessIdentity(42, JSON.stringify({ StartEpochMs: 1791223000000, CommandLine: command })),
      { pid: 42, startEpochMs: 1791223000000, command });
    assert.equal(parseWindowsProcessIdentity(42, JSON.stringify({ CreationDate: "/Date(1791223000000)/", CommandLine: command })), null);
    assert.equal(parseWindowsProcessIdentity(42, JSON.stringify({ StartEpochMs: 1791223000000, CommandLine: " " })), null);
    assert.equal(parseWindowsProcessIdentity(42, "invalid"), null);
    const calls = [];
    context.mock.method(childProcess, "execFileSync", (file, args) => {
      calls.push({ file, args });
      return args.at(-1).includes("StartEpochMs")
        ? JSON.stringify({ StartEpochMs: 1791223000000, CommandLine: command }) : command;
    });
    assert.deepEqual(readProcessIdentity(42, "win32"), { pid: 42, startEpochMs: 1791223000000, command });
    assert.equal(readProcessCommand(42, "win32"), command);
    assert.equal(calls.length, 2);
    for (const call of calls) {
      assert.equal(call.file, path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"));
      assert.match(call.args.at(-1), /OutputEncoding.*UTF8Encoding/);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
