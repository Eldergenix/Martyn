import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
const pending = new Map();
const healthPath = "/api/composio/desktop/health";
const xml = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");

async function readOptional(filename) {
  try { return await readFile(filename, "utf8"); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

export async function waitForPraxaConnectors(origin, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let response;
    try {
      response = await fetch(`${origin}${healthPath}`, { redirect: "error", signal: AbortSignal.timeout(750) });
    } catch {}
    if (response != null) {
      const result = response.ok ? await response.json().catch(() => null) : null;
      if (!response.ok) await response.body?.cancel();
      if (result?.service === "praxa-desktop-connectors" && result.ready === true) return;
      throw new Error("The configured local plugins port is occupied by a service without the expected readiness response.");
    }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error("The local plugins service did not start.");
}

/** Supervise only the explicitly configured local backend; hosted APIs stay external. */
export async function ensurePraxaConnectorsService({ root, env = process.env }) {
  if (process.platform !== "darwin" || !env.PRAXA_API_ORIGIN?.trim()) return;
  const origin = new URL(env.PRAXA_API_ORIGIN);
  if (origin.protocol !== "http:" || origin.hostname !== "127.0.0.1") return;
  if (origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error("The local plugins service requires a plain loopback origin.");
  }
  const key = origin.origin;
  if (pending.has(key)) return pending.get(key);
  const operation = startService(root, env, origin);
  pending.set(key, operation);
  try { return await operation; }
  finally { if (pending.get(key) === operation) pending.delete(key); }
}

async function startService(root, env, origin) {
  const saved = JSON.parse(await readOptional(path.join(root, ".cache/praxa-connectors-service.json")) ?? "{}");
  const envFile = env.PRAXA_ENV_FILE || saved.envFile;
  const praxaRoot = env.PRAXA_CONNECTORS_ROOT || saved.praxaRoot || (envFile ? path.dirname(envFile) : undefined);
  const sourceArchive = env.PRAXA_CONNECTORS_SOURCE_ARCHIVE || saved.sourceArchive;
  const nodeExecutable = saved.nodeExecutable || process.execPath;
  const script = path.join(root, "scripts/start-praxa-connectors.mjs");
  for (const value of [root, envFile, praxaRoot, nodeExecutable, ...(sourceArchive ? [sourceArchive] : [])]) {
    if (typeof value !== "string" || !path.isAbsolute(value)) throw new Error("Local plugins startup requires absolute source, environment, and Node paths.");
    await access(value);
  }
  await access(script);
  const label = `com.praxa.desktop-connectors.${createHash("sha256").update(origin.origin).digest("hex").slice(0, 12)}`;
  const domain = `gui/${process.getuid()}`;
  const target = `${domain}/${label}`;
  const plistPath = path.join(os.homedir(), "Library/LaunchAgents", `${label}.plist`);
  // launchd cannot use a Downloads checkout as its working directory or log
  // destination. Keep its standalone runner in the app's own support directory.
  const supportDirectory = path.join(os.homedir(), "Library/Application Support/Praxa/DesktopConnectors", label);
  const runnerPath = path.join(supportDirectory, "start-praxa-connectors.mjs");
  const logPath = path.join(supportDirectory, "service.log");
  const runner = await readFile(script, "utf8");
  const runnerChanged = await readOptional(runnerPath) !== runner;
  const args = [nodeExecutable, runnerPath, "--praxa-root", praxaRoot, "--env-file", envFile,
    "--port", origin.port || "80", ...(sourceArchive ? ["--source-archive", sourceArchive] : [])];
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${xml(label)}</string>
<key>ProgramArguments</key><array>${args.map(value => `<string>${xml(value)}</string>`).join("")}</array>
<key>WorkingDirectory</key><string>${xml(supportDirectory)}</string>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>5</integer>
<key>ProcessType</key><string>Background</string>
<key>StandardOutPath</key><string>${xml(logPath)}</string>
<key>StandardErrorPath</key><string>${xml(logPath)}</string>
</dict></plist>
`;
  const launchctl = async (...args) => execute("/bin/launchctl", args, { timeout: 10_000, maxBuffer: 256 * 1024 });
  let loaded = await launchctl("print", target).then(() => true, () => false);
  if (runnerChanged || await readOptional(plistPath) !== plist) {
    if (loaded) { await launchctl("bootout", target); loaded = false; }
    await mkdir(path.dirname(plistPath), { recursive: true });
    await mkdir(supportDirectory, { recursive: true, mode: 0o700 });
    await writeFile(runnerPath, runner, { mode: 0o600 });
    const temporary = `${plistPath}.${process.pid}.tmp`;
    await writeFile(temporary, plist, { mode: 0o600 });
    await rename(temporary, plistPath);
  }
  if (!loaded) {
    try { await launchctl("bootstrap", domain, plistPath); }
    catch (error) {
      // A second app launch may have registered the same single launchd job.
      if (!await launchctl("print", target).then(() => true, () => false)) throw error;
    }
  }
  try { await waitForPraxaConnectors(origin.origin); }
  catch (error) { throw new Error(`${error.message} See ${logPath}`, { cause: error }); }
  return { label, plistPath, logPath, origin: origin.origin };
}
