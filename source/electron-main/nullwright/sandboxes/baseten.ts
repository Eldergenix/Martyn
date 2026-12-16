import { randomBytes } from "node:crypto";
import { SandboxHttpError, sandboxFetch, sandboxJson } from "./http.js";
import type { SandboxAdapter, SandboxKey } from "./types.js";

// Baseten Sandboxes: the management API (api.baseten.co/v1/sandboxes) creates
// and deletes sandboxes with the user's API key; commands go to the sandbox's
// own URL with a short-lived sandbox access token (POST /v1/token). The saved
// secret is the Baseten API key. Baseten documents no way to turn off outbound
// internet, so blocksInternet is false.

const name = "Baseten";
const api = "https://api.baseten.co";
const maxOutput = 1024 * 1024;
/** Baseten times out requests to a sandbox URL after 120 seconds. */
const maxWaitSeconds = 110;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function init(secret: string, method: string, body?: unknown, timeoutMs?: number): RequestInit & { timeoutMs?: number } {
  return { method, headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json" },
    ...(timeoutMs === undefined ? {} : { timeoutMs }), ...(body === undefined ? {} : { body: JSON.stringify(body) }) };
}

function text(value: unknown): string {
  return typeof value === "string" ? value.slice(0, maxOutput) : "";
}

/** The handle is "<sandbox name>|<sandbox url>", so exec needs no extra lookup. */
function split(handle: string): { sandbox: string; url: string } {
  const [sandbox = "", url = ""] = handle.split("|");
  if (!sandbox || !url.startsWith("https://")) throw new Error("Baseten sandbox handle is not valid.");
  return { sandbox, url: url.replace(/\/+$/, "") };
}

async function status(key: SandboxKey, sandbox: string, signal: AbortSignal): Promise<string> {
  const data = await sandboxJson(name, api + "/v1/sandboxes/instances/" + sandbox, init(key.secret, "GET"), signal);
  return typeof data.status === "string" ? data.status : "";
}

export const baseten: SandboxAdapter = {
  provider: "baseten",
  blocksInternet: false,
  async create(key, options, signal) {
    const sandbox = "nullwright-" + randomBytes(6).toString("hex");
    const body = { name: sandbox, lifecycle: { expiration_policies: [
      { type: "TTL_MAX_AGE", value: Math.max(1, Math.round(options.minutes)) + "m", action: "DELETE" }] } };
    const data = await sandboxJson(name, api + "/v1/sandboxes/instances", init(key.secret, "POST", body, 120000), signal);
    const url = data.url;
    if (typeof url !== "string" || !url.startsWith("https://")) throw new Error("Baseten returned no sandbox address.");
    const handle = sandbox + "|" + url.replace(/\/+$/, "");
    try {
      for (let tries = 0; tries < 90; tries++) {
        const current = tries === 0 && typeof data.status === "string" ? data.status : await status(key, sandbox, signal);
        if (current === "DEPLOYED") return handle;
        if (!["DEPLOYING", "BUILDING", "UPLOADING", "UNARCHIVING", ""].includes(current))
          throw new Error("Baseten could not start the sandbox.");
        await new Promise(resolve => setTimeout(resolve, 1000));
        signal.throwIfAborted();
      }
      throw new Error("Baseten did not start the sandbox in time.");
    } catch (error) {
      await baseten.destroy(key, handle);
      throw error;
    }
  },
  async exec(key, handle, command, timeoutSeconds, signal) {
    const { url } = split(handle);
    const seconds = Math.min(timeoutSeconds, maxWaitSeconds);
    const minted = await sandboxJson(name, api + "/v1/token", init(key.secret, "POST", { scopes: ["sandboxes"] }), signal);
    if (typeof minted.token !== "string") throw new Error("Baseten returned no sandbox token.");
    const body = { command: "sh -c '" + command.replaceAll("'", "'\\''") + "'", waitForCompletion: true, timeout: seconds };
    const result = await sandboxJson(name, url + "/process", init(minted.token, "POST", body, seconds * 1000 + 10000), signal);
    // The process record comes back with HTTP 200 even when the command fails.
    const exitCode = typeof result.exitCode === "number" ? result.exitCode : result.status === "running" || result.status === "killed" ? 124 : 1;
    return { exitCode, stdout: text(result.stdout), stderr: text(result.stderr) };
  },
  async destroy(key, handle) {
    const { sandbox } = split(handle);
    try {
      await sandboxFetch(name, api + "/v1/sandboxes/instances/" + sandbox, init(key.secret, "DELETE", undefined, 30000), AbortSignal.timeout(35000));
    } catch (error) {
      if (error instanceof SandboxHttpError && error.status === 404) return;
      throw error;
    }
  },
};
