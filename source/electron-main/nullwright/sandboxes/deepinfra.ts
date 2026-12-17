import { SandboxHttpError, sandboxFetch, sandboxJson } from "./http.js";
import type { CreateOptions, ExecResult, SandboxAdapter, SandboxKey } from "./types.js";

// DeepInfra Sandboxes: Bearer key (needs the compute:sandbox scope). No image
// is passed, so the default Ubuntu image (python, node, git) is used. The docs
// describe no way to turn off outbound internet, so blocksInternet is false.
const NAME = "DeepInfra";
const API = "https://api.deepinfra.com/v1/sandboxes";
const OUTPUT_CAP = 1024 * 1024;

function headers(key: SandboxKey): Record<string, string> {
  return { Authorization: "Bearer " + key.secret, "Content-Type": "application/json" };
}
function sandboxUrl(id: string): string { return API + "/" + encodeURIComponent(id); }
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  });
}

async function create(key: SandboxKey, options: CreateOptions, signal: AbortSignal): Promise<string> {
  // timeout_seconds is DeepInfra's idle timeout, the closest thing to a lifetime it offers.
  const body = await sandboxJson(NAME, API, {
    method: "POST", headers: headers(key),
    body: JSON.stringify({ plan: "small", timeout_seconds: Math.max(1, Math.round(options.minutes)) * 60 }),
  }, signal);
  const id = typeof body.sandbox_id === "string" ? body.sandbox_id : "";
  if (!id) throw new Error(NAME + " did not return a sandbox ID.");
  options.onAllocated?.(id);
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const info = await sandboxJson(NAME, sandboxUrl(id), { headers: headers(key) }, signal);
    if (info.state === "running") return id;
    if (info.state === "failed") throw new Error(NAME + " could not start the sandbox.");
    signal.throwIfAborted();
    await delay(1000, signal);
  }
  throw new Error(NAME + " sandbox did not become ready in time.");
}

class Output {
  private parts: string[] = [];
  private size = 0;
  add(value: string): void {
    const room = OUTPUT_CAP - this.size;
    if (room <= 0) return;
    const part = Buffer.byteLength(value) > room ? Buffer.from(value).subarray(0, room).toString() : value;
    this.parts.push(part);
    this.size += Buffer.byteLength(part);
  }
  toString(): string { return this.parts.join(""); }
}

/** The response is NDJSON; the last line is {"returncode": N} or {"error": "..."}. */
function handleLine(line: string, stdout: Output, stderr: Output): number | undefined {
  if (!line.trim()) return undefined;
  let event: unknown;
  try { event = JSON.parse(line); } catch { throw new Error(NAME + " returned unreadable data."); }
  if (!event || typeof event !== "object") return undefined;
  const entry = event as Record<string, unknown>;
  if (typeof entry.stdout === "string") stdout.add(entry.stdout);
  if (typeof entry.stderr === "string") stderr.add(entry.stderr);
  if (typeof entry.error === "string") throw new Error(NAME + " could not finish the command.");
  return typeof entry.returncode === "number" ? entry.returncode : undefined;
}

async function exec(key: SandboxKey, id: string, command: string, timeoutSeconds: number, signal: AbortSignal): Promise<ExecResult> {
  const limit = AbortSignal.timeout(timeoutSeconds * 1000);
  const stdout = new Output(), stderr = new Output();
  let exitCode: number | undefined;
  try {
    const response = await sandboxFetch(NAME, sandboxUrl(id) + "/exec", {
      method: "POST", headers: headers(key),
      body: JSON.stringify({ command: ["sh", "-c", command], timeout_seconds: timeoutSeconds }),
      timeoutMs: (timeoutSeconds + 15) * 1000,
    }, AbortSignal.any([signal, limit]));
    if (!response.body) throw new Error(NAME + " returned no output stream.");
    let buffered = "";
    const decoder = new TextDecoder();
    for await (const chunk of response.body) {
      buffered += decoder.decode(chunk, { stream: true });
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      for (const line of lines) exitCode = handleLine(line, stdout, stderr) ?? exitCode;
    }
    exitCode = handleLine(buffered, stdout, stderr) ?? exitCode;
  } catch (error) {
    signal.throwIfAborted();
    if (!limit.aborted) throw error;
    return { exitCode: 124, stdout: stdout.toString(), stderr: stderr.toString() + "\nCommand timed out." };
  }
  if (exitCode === undefined) throw new Error(NAME + " ended the command without an exit code.");
  return { exitCode, stdout: stdout.toString(), stderr: stderr.toString() };
}

async function destroy(key: SandboxKey, id: string): Promise<void> {
  try {
    await sandboxFetch(NAME, sandboxUrl(id), { method: "DELETE", headers: headers(key) }, AbortSignal.timeout(30000));
  } catch (error) {
    if (!(error instanceof SandboxHttpError && error.status === 404)) throw error;
  }
}

export const deepinfra: SandboxAdapter = { provider: "deepinfra", blocksInternet: false, create, exec, destroy };
