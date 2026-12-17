import { SandboxHttpError, sandboxFetch, sandboxJson } from "./http.js";
import type { CreateOptions, ExecResult, SandboxAdapter, SandboxKey } from "./types.js";

// Daytona: control plane at app.daytona.io/api (Bearer key). Commands go to the
// toolbox proxy URL the API reports for the sandbox. No snapshot is named, so
// Daytona's default snapshot (Debian with python3, node and common tools) is used.
const NAME = "Daytona";
const API = "https://app.daytona.io/api";
const OUTPUT_CAP = 1024 * 1024;

function headers(key: SandboxKey): Record<string, string> {
  return { Authorization: "Bearer " + key.secret, "Content-Type": "application/json" };
}
function sandboxUrl(id: string): string { return API + "/sandbox/" + encodeURIComponent(id); }
function shellQuote(value: string): string { return "'" + value.replace(/'/g, "'\\''") + "'"; }
function cap(value: string): string {
  return Buffer.byteLength(value) > OUTPUT_CAP ? Buffer.from(value).subarray(0, OUTPUT_CAP).toString() : value;
}
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  });
}

async function create(key: SandboxKey, options: CreateOptions, signal: AbortSignal): Promise<string> {
  const minutes = Math.max(1, Math.round(options.minutes));
  // ttlMinutes is a hard wall-clock cap; autoStopInterval stops it sooner when idle.
  const body = await sandboxJson(NAME, API + "/sandbox", {
    method: "POST", headers: headers(key),
    body: JSON.stringify({ networkBlockAll: !options.internet, autoStopInterval: minutes, ttlMinutes: minutes }),
  }, signal);
  const id = typeof body.id === "string" ? body.id : "";
  if (!id) throw new Error(NAME + " did not return a sandbox ID.");
  options.onAllocated?.(id);
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const info = attempt === 0 && body.state === "started" ? body
      : await sandboxJson(NAME, sandboxUrl(id), { headers: headers(key) }, signal);
    if (info.state === "started") return id;
    if (info.state === "error" || info.state === "build_failed") throw new Error(NAME + " could not start the sandbox.");
    signal.throwIfAborted();
    await delay(1000, signal);
  }
  throw new Error(NAME + " sandbox did not become ready in time.");
}

async function toolboxUrl(key: SandboxKey, id: string, signal: AbortSignal): Promise<string> {
  const body = await sandboxJson(NAME, API + "/sandbox/" + encodeURIComponent(id) + "/toolbox-proxy-url",
    { headers: headers(key) }, signal);
  const base = typeof body.url === "string" ? body.url.replace(/\/+$/, "") : "";
  // The key is sent to this URL, so refuse anything that is not HTTPS.
  if (!base.startsWith("https://")) throw new Error(NAME + " returned an unusable command address.");
  return base + "/" + encodeURIComponent(id);
}

async function exec(key: SandboxKey, id: string, command: string, timeoutSeconds: number, signal: AbortSignal): Promise<ExecResult> {
  const base = await toolboxUrl(key, id, signal);
  try {
    const body = await sandboxJson(NAME, base + "/process/execute", {
      method: "POST", headers: headers(key),
      body: JSON.stringify({ command: "sh -c " + shellQuote(command), timeout: timeoutSeconds }),
      timeoutMs: (timeoutSeconds + 15) * 1000,
    }, signal);
    if (typeof body.result !== "string") throw new Error(NAME + " returned unreadable data.");
    // The toolbox merges stdout and stderr into result.
    return { exitCode: typeof body.exitCode === "number" ? body.exitCode : 0, stdout: cap(body.result), stderr: "" };
  } catch (error) {
    if (error instanceof SandboxHttpError && error.status === 408) {
      return { exitCode: 124, stdout: "", stderr: "Command timed out." };
    }
    throw error;
  }
}

async function destroy(key: SandboxKey, id: string): Promise<void> {
  try {
    await sandboxFetch(NAME, sandboxUrl(id), { method: "DELETE", headers: headers(key) }, AbortSignal.timeout(30000));
  } catch (error) {
    if (!(error instanceof SandboxHttpError && error.status === 404)) throw error;
  }
}

export const daytona: SandboxAdapter = { provider: "daytona", blocksInternet: true, create, exec, destroy };
