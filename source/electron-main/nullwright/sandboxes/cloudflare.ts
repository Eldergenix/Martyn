import { SandboxHttpError, sandboxFetch, sandboxJson } from "./http.js";
import type { ExecResult, SandboxAdapter, SandboxKey } from "./types.js";

// Cloudflare Sandbox has no public REST API, so the user deploys the Worker in
// ./cloudflare-worker and saves "https://<worker-host>#<token>" as the key.
const NAME = "Cloudflare";
const OUTPUT_CAP = 1024 * 1024;
const SANDBOX_ID = /^nw-[a-f0-9]{32}$/;
const BAD_SECRET = NAME + " key must look like https://<worker-host>#<token>, with a token of 32 or more letters, digits, - or _.";

/** Splits the saved secret into the Worker's origin and its bearer token. Strict on purpose. */
export function parseCloudflareSecret(secret: string): { base: string; token: string } {
  const hash = secret.indexOf("#");
  if (hash < 0) throw new Error(BAD_SECRET);
  const address = secret.slice(0, hash);
  const token = secret.slice(hash + 1);
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(token) || !address.startsWith("https://")) throw new Error(BAD_SECRET);
  let url: URL;
  try { url = new URL(address); } catch { throw new Error(BAD_SECRET); }
  const bare = url.hostname.includes(".") && !url.username && !url.password && !url.search
    && (address === "https://" + url.host || address === "https://" + url.host + "/");
  if (!bare) throw new Error(BAD_SECRET);
  return { base: "https://" + url.host, token };
}

function call(key: SandboxKey, path: string, method: string, body?: unknown) {
  const { base, token } = parseCloudflareSecret(key.secret);
  const init: RequestInit = { method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  return { url: base + path, init };
}

function cap(value: unknown): string { return typeof value === "string" ? value.slice(0, OUTPUT_CAP) : ""; }

async function create(key: SandboxKey, options: { internet: boolean; minutes: number }, signal: AbortSignal): Promise<string> {
  const { url, init } = call(key, "/sandboxes", "POST", { internet: options.internet, minutes: options.minutes });
  const body = await sandboxJson(NAME, url, { ...init, timeoutMs: 120000 }, signal);
  if (typeof body.id !== "string" || !SANDBOX_ID.test(body.id)) throw new Error(NAME + " did not return a sandbox ID.");
  return body.id;
}

async function exec(key: SandboxKey, id: string, command: string, timeoutSeconds: number, signal: AbortSignal): Promise<ExecResult> {
  if (!SANDBOX_ID.test(id)) throw new Error(NAME + " sandbox ID is not valid.");
  const { url, init } = call(key, "/sandboxes/" + id + "/exec", "POST", { command, timeoutSeconds });
  const body = await sandboxJson(NAME, url, { ...init, timeoutMs: (timeoutSeconds + 30) * 1000 }, signal);
  const exitCode = body.exitCode;
  if (typeof exitCode !== "number" || !Number.isInteger(exitCode)) throw new Error(NAME + " returned an unreadable command result.");
  return { exitCode, stdout: cap(body.stdout), stderr: cap(body.stderr) };
}

async function destroy(key: SandboxKey, id: string): Promise<void> {
  if (!SANDBOX_ID.test(id)) return;
  const { url, init } = call(key, "/sandboxes/" + id, "DELETE");
  try {
    await (await sandboxFetch(NAME, url, { ...init, timeoutMs: 30000 }, new AbortController().signal)).body?.cancel();
  } catch (error) {
    if (!(error instanceof SandboxHttpError && error.status === 404)) throw error;
  }
}

export const cloudflare: SandboxAdapter = { provider: "cloudflare", blocksInternet: true, create, exec, destroy };
