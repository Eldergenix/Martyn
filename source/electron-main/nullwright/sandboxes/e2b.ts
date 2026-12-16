import { SandboxHttpError, sandboxFetch, sandboxJson } from "./http.js";
import type { ExecResult, SandboxAdapter, SandboxKey } from "./types.js";

// E2B: control plane at api.e2b.app (X-API-Key). Commands run through the
// sandbox's own envd daemon over Connect RPC. The "base" template is E2B's
// small Debian image with a shell, python3 and curl.
const NAME = "E2B";
const API = "https://api.e2b.app";
const ENVD_PORT = 49983;
const OUTPUT_CAP = 1024 * 1024;

type Access = { token: string; domain: string };
const access = new Map<string, Access>();

function text(value: unknown): string | undefined { return typeof value === "string" && value ? value : undefined; }
function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function apiHeaders(key: SandboxKey): Record<string, string> {
  return { "X-API-Key": key.secret, "Content-Type": "application/json" };
}
function sandboxPath(id: string): string { return API + "/sandboxes/" + encodeURIComponent(id); }

function remember(id: string, body: Record<string, unknown>): void {
  const token = text(body.envdAccessToken);
  if (token) access.set(id, { token, domain: text(body.domain) ?? "e2b.app" });
}

async function accessFor(key: SandboxKey, id: string, signal: AbortSignal): Promise<Access> {
  const known = access.get(id);
  if (known) return known;
  remember(id, await sandboxJson(NAME, sandboxPath(id), { headers: apiHeaders(key) }, signal));
  const found = access.get(id);
  if (!found) throw new Error(NAME + " did not return sandbox access details.");
  return found;
}

async function create(key: SandboxKey, options: { internet: boolean; minutes: number }, signal: AbortSignal): Promise<string> {
  const body = await sandboxJson(NAME, API + "/sandboxes", {
    method: "POST", headers: apiHeaders(key),
    body: JSON.stringify({ templateID: "base", timeout: Math.max(1, Math.round(options.minutes)) * 60,
      allow_internet_access: options.internet }),
  }, signal);
  const id = text(body.sandboxID);
  if (!id) throw new Error(NAME + " did not return a sandbox ID.");
  remember(id, body);
  return id;
}

/** Connect streaming frames: 1 flag byte, 4-byte big-endian length, JSON payload. */
function frame(message: unknown): Buffer {
  const payload = Buffer.from(JSON.stringify(message));
  const head = Buffer.alloc(5);
  head.writeUInt32BE(payload.length, 1);
  return Buffer.concat([head, payload]);
}

class Output {
  private chunks: Buffer[] = [];
  private size = 0;
  add(base64: string): void {
    const room = OUTPUT_CAP - this.size;
    if (room <= 0) return;
    const bytes = Buffer.from(base64, "base64").subarray(0, room);
    this.chunks.push(bytes);
    this.size += bytes.length;
  }
  toString(): string { return Buffer.concat(this.chunks).toString("utf8"); }
}

async function* frames(body: ReadableStream<Uint8Array>): AsyncGenerator<{ flags: number; message: Record<string, unknown> }> {
  let pending = Buffer.alloc(0);
  for await (const chunk of body) {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 5) {
      const length = pending.readUInt32BE(1);
      if (length > 16 * 1024 * 1024) throw new Error(NAME + " returned an oversized message.");
      if (pending.length < 5 + length) break;
      let parsed: unknown;
      try { parsed = JSON.parse(pending.subarray(5, 5 + length).toString("utf8") || "{}"); }
      catch { throw new Error(NAME + " returned unreadable data."); }
      yield { flags: pending.readUInt8(0), message: record(parsed) ?? {} };
      pending = pending.subarray(5 + length);
    }
  }
}

async function exec(key: SandboxKey, id: string, command: string, timeoutSeconds: number, signal: AbortSignal): Promise<ExecResult> {
  const { token, domain } = await accessFor(key, id, signal);
  const limit = AbortSignal.timeout(timeoutSeconds * 1000);
  const combined = AbortSignal.any([signal, limit]);
  const stdout = new Output(), stderr = new Output();
  let exitCode: number | undefined;
  try {
    const response = await sandboxFetch(NAME, "https://" + ENVD_PORT + "-" + encodeURIComponent(id) + "." + domain + "/process.Process/Start", {
      method: "POST",
      headers: { "Content-Type": "application/connect+json", "Connect-Protocol-Version": "1", "X-Access-Token": token,
        "E2b-Sandbox-Id": id, "E2b-Sandbox-Port": String(ENVD_PORT),
        Authorization: "Basic " + Buffer.from("user:").toString("base64") },
      body: new Blob([new Uint8Array(frame({ process: { cmd: "/bin/sh", args: ["-c", command] }, stdin: false }))]),
      timeoutMs: (timeoutSeconds + 15) * 1000,
    }, combined);
    if (!response.body) throw new Error(NAME + " returned no output stream.");
    for await (const { flags, message } of frames(response.body)) {
      if (flags & 2) { // end-of-stream: carries an error object on failure
        if (record(message.error)) throw new Error(NAME + " could not run the command.");
        continue;
      }
      const event = record(message.event);
      const data = record(event?.data), end = record(event?.end);
      if (typeof data?.stdout === "string") stdout.add(data.stdout);
      if (typeof data?.stderr === "string") stderr.add(data.stderr);
      if (end) exitCode = typeof end.exitCode === "number" ? end.exitCode : 0;
    }
  } catch (error) {
    signal.throwIfAborted();
    if (!limit.aborted) throw error;
    return { exitCode: 124, stdout: stdout.toString(), stderr: stderr.toString() + "\nCommand timed out." };
  }
  if (exitCode === undefined) throw new Error(NAME + " ended the command without an exit code.");
  return { exitCode, stdout: stdout.toString(), stderr: stderr.toString() };
}

async function destroy(key: SandboxKey, id: string): Promise<void> {
  access.delete(id);
  try {
    await sandboxFetch(NAME, sandboxPath(id), { method: "DELETE", headers: apiHeaders(key) }, AbortSignal.timeout(30000));
  } catch (error) {
    if (!(error instanceof SandboxHttpError && error.status === 404)) throw error;
  }
}

export const e2b: SandboxAdapter = { provider: "e2b", blocksInternet: true, create, exec, destroy };
