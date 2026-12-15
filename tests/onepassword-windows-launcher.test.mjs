import assert from "node:assert/strict";
import { chmod, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../source/electron-main/onepassword");
let directory, launcher, runtime, bridge;
before(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "grok-onepassword-invocation-"));
  const loaded = [];
  for (const name of ["onepassword-windows-launcher", "onepassword-cli-runtime", "onepassword-provisioning-bridge"]) {
    const outfile = path.join(directory, `${name}.mjs`);
    await build({ entryPoints: [path.join(sourceRoot, `${name}.ts`)], outfile, bundle: true, format: "esm", platform: "node", logLevel: "silent" });
    loaded.push(await import(pathToFileURL(outfile).href));
  }
  [launcher, runtime, bridge] = loaded;
});
after(async () => { if (directory != null) await rm(directory, { recursive: true, force: true }); });

test("Windows request data stays outside the encoded program and cannot become PowerShell source", () => {
  const executable = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
  const opPath = "C:\\工具\\op'; Write-Output 'injected'.exe";
  const invocation = launcher.windowsOnePasswordInvocation(executable, opPath, ["vault", "create", 'Quoted "name" & data']);
  const request = JSON.parse(invocation.env[launcher.ONEPASSWORD_WINDOWS_REQUEST_ENV]);
  assert.equal(request.path, opPath);
  assert.equal(request.commandLine, '"vault" "create" "Quoted \\"name\\" & data"');
  const program = Buffer.from(invocation.args.at(-1), "base64").toString("utf16le");
  assert.equal(program.includes(opPath), false);
  assert.equal(program.includes('Quoted "name" & data'), false);
  assert.match(program, /GetEnvironmentVariable\('SAND_ONEPASSWORD_REQUEST', 'Process'\)/);
  assert.ok(program.indexOf("SetEnvironmentVariable('SAND_ONEPASSWORD_REQUEST', $null, 'Process')") < program.indexOf("Add-Type"));
});

test("Long request paths do not grow the Windows command line and oversized environment values fail explicitly", () => {
  const executable = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
  const short = launcher.windowsOnePasswordInvocation(executable, "C:\\CLI\\op.exe", ["account", "list"]);
  const longPath = `C:\\${"nested\\".repeat(1000)}op.exe`;
  const long = launcher.windowsOnePasswordInvocation(executable, longPath, ["account", "list"]);
  assert.deepEqual(long.args, short.args);
  assert.equal(JSON.parse(long.env[launcher.ONEPASSWORD_WINDOWS_REQUEST_ENV]).path, longPath);
  const commandLength = [long.file, ...long.args].map(launcher.quoteWindowsArgument).join(" ").length + 1;
  assert.ok(commandLength <= 32767);
  assert.throws(() => launcher.windowsOnePasswordInvocation(executable, `C:\\${"a".repeat(32767)}\\op.exe`, []), /Windows environment value limit/);
});

test("Windows version and signature verification receive the request environment with inherited OP credentials removed", async () => {
  const op = path.join(directory, "op.exe");
  await writeFile(op, "fixture, never executed");
  const calls = [];
  const windows = new runtime.SandOnePasswordCliRuntime({
    platform: "win32", arch: "x64", installRoot: path.join(directory, "managed"), launcherPath: "unused", systemPaths: [op],
    env: { OP_SESSION_TEST: "secret", op_service_account_token: "secret" },
    runProcess: async (file, args, options) => { calls.push({ file, args, options }); return { stdout: "2.35.0", stderr: "" }; },
  });
  windows.resolveVerifiedLauncherPath = async () => "fixture-system-powershell";
  const inspected = await windows.inspect(new AbortController().signal);
  assert.equal(inspected.selected.path, op);
  await windows.verify(op, new AbortController().signal);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.file, "fixture-system-powershell");
    assert.equal(call.options.env.OP_SESSION_TEST, undefined);
    assert.equal(call.options.env.op_service_account_token, undefined);
    assert.equal(JSON.parse(call.options.env[launcher.ONEPASSWORD_WINDOWS_REQUEST_ENV]).path, await realpath(op));
  }
  assert.equal(JSON.parse(calls[0].options.env[launcher.ONEPASSWORD_WINDOWS_REQUEST_ENV]).commandLine, '"--version"');
  assert.equal(JSON.parse(calls[1].options.env[launcher.ONEPASSWORD_WINDOWS_REQUEST_ENV]).commandLine, null);
});

test("The provisioning bridge forwards invocation data over an inherited request variable", async () => {
  const candidate = { source: "system", state: "ready", path: "C:\\CLI\\op.exe", version: "2.35.0", signature: "verified" };
  const runtimePort = {
    async inspect() { return { platformSupported: true, selected: candidate, candidates: [candidate], detail: "fixture ready" }; },
    async prepareManaged() { throw new Error("unexpected preparation"); },
    async resolveVerifiedLauncherPath() { throw new Error("Windows must use the verified invocation"); },
    async resolveVerifiedInvocation(op, args) { return launcher.windowsOnePasswordInvocation("fixture-system-powershell", op, args); },
  };
  const previous = process.env[launcher.ONEPASSWORD_WINDOWS_REQUEST_ENV];
  process.env[launcher.ONEPASSWORD_WINDOWS_REQUEST_ENV] = "untrusted inherited request";
  try {
    const provisioning = new bridge.OnePasswordDesktopProvisioningBridge({ runtime: runtimePort, prepareManagedCli: false, executor: async (file, args, options) => {
      assert.equal(file, "fixture-system-powershell");
      assert.ok(args.includes("-EncodedCommand"));
      const request = JSON.parse(options.env[launcher.ONEPASSWORD_WINDOWS_REQUEST_ENV]);
      assert.equal(request.path, candidate.path);
      assert.equal(request.commandLine, '"account" "list" "--format=json"');
      return { stdout: "[]", stderr: "" };
    } });
    assert.deepEqual(await provisioning.listAccounts(new AbortController().signal), []);
  } finally {
    if (previous == null) delete process.env[launcher.ONEPASSWORD_WINDOWS_REQUEST_ENV];
    else process.env[launcher.ONEPASSWORD_WINDOWS_REQUEST_ENV] = previous;
  }
});

test("macOS retains its verified native launcher and realpath argv", async () => {
  const op = path.join(directory, "mac-op"), nativeLauncher = path.join(directory, "mac-launcher");
  await writeFile(op, "fixture, never executed");
  await writeFile(nativeLauncher, "fixture, never executed");
  await chmod(nativeLauncher, 0o700);
  const calls = [];
  const mac = new runtime.SandOnePasswordCliRuntime({ platform: "darwin", arch: "arm64", installRoot: path.join(directory, "mac-managed"), launcherPath: nativeLauncher, runProcess: async (file, args) => { calls.push({ file, args }); return { stdout: "", stderr: "" }; } });
  const invocation = await mac.resolveVerifiedInvocation(op, ["account", "list"], new AbortController().signal);
  assert.deepEqual(invocation, { file: await realpath(nativeLauncher), args: [await realpath(op), "account", "list"] });
  assert.equal(calls[0].file, "/usr/bin/codesign");
  assert.ok(calls[0].args.includes(`-R=${runtime.SAND_OP_LAUNCHER_CODESIGN_REQUIREMENT}`));
});
