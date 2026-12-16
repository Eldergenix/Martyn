import { randomBytes } from "node:crypto";
import { SandboxHttpError, sandboxFetch, sandboxJson } from "./http.js";
import type { SandboxAdapter, SandboxKey } from "./types.js";

// Vercel Sandbox over its REST API (the one the @vercel/sandbox SDK calls).
// The saved secret is "TEAM_ID:PROJECT_ID:ACCESS_TOKEN" (team_..., prj_..., a
// Vercel access token): sandboxes belong to a project, and this adapter never
// creates a project, so the user names an existing one.

const name = "Vercel";
const base = "https://api.vercel.com";
const maxOutput = 1024 * 1024;
const slow = "did not answer in time";

type Auth = { team: string; project: string; token: string };

function auth(key: SandboxKey): Auth {
  const [team, project, ...rest] = key.secret.split(":");
  const token = rest.join(":");
  if (!team || !project || !token) throw new Error("The Vercel key must look like TEAM_ID:PROJECT_ID:ACCESS_TOKEN.");
  return { team, project, token };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function init(a: Auth, method: string, body?: unknown, timeoutMs?: number): RequestInit & { timeoutMs?: number } {
  return { method, headers: { Authorization: "Bearer " + a.token, "Content-Type": "application/json" },
    ...(timeoutMs === undefined ? {} : { timeoutMs }), ...(body === undefined ? {} : { body: JSON.stringify(body) }) };
}

function url(a: Auth, path: string, extra: Record<string, string> = {}): string {
  return base + path + "?" + new URLSearchParams({ teamId: a.team, ...extra });
}

async function sessionStatus(a: Auth, session: string, signal: AbortSignal): Promise<string> {
  const data = await sandboxJson(name, url(a, "/v2/sandboxes/sessions/" + session), init(a, "GET"), signal);
  const status = record(data.session).status;
  return typeof status === "string" ? status : "";
}

/** Reads NDJSON log lines ({stream, data}) into stdout and stderr, each capped. */
async function readLogs(a: Auth, session: string, command: string, signal: AbortSignal) {
  const response = await sandboxFetch(name, url(a, "/v2/sandboxes/sessions/" + session + "/cmd/" + command + "/logs"),
    init(a, "GET", undefined, 30000), signal);
  const out = { stdout: "", stderr: "" };
  const decoder = new TextDecoder();
  let pending = "";
  let total = 0;
  const take = (line: string) => {
    let entry: Record<string, unknown>;
    try { entry = record(JSON.parse(line)); } catch { return; }
    const stream = entry.stream === "stdout" || entry.stream === "stderr" ? entry.stream : null;
    if (stream && typeof entry.data === "string" && out[stream].length < maxOutput)
      out[stream] = (out[stream] + entry.data).slice(0, maxOutput);
  };
  if (!response.body) return out;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    pending += decoder.decode(value, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    lines.forEach(take);
    if (total > 16 * maxOutput) { await reader.cancel(); break; }
  }
  if (pending) take(pending);
  return out;
}

export const vercel: SandboxAdapter = {
  provider: "vercel",
  blocksInternet: true,
  async create(key, options, signal) {
    const a = auth(key);
    const sandboxName = "nullwright-" + randomBytes(6).toString("hex");
    const body: Record<string, unknown> = {
      projectId: a.project, name: sandboxName, persistent: false, timeout: Math.round(options.minutes * 60000),
    };
    if (!options.internet) body.networkPolicy = { mode: "deny-all" };
    const data = await sandboxJson(name, url(a, "/v3/sandboxes"), init(a, "POST", body, 120000), signal);
    const session = record(data.session);
    const id = session.id;
    if (typeof id !== "string" || !id) throw new Error("Vercel returned no sandbox session.");
    const handle = sandboxName + "/" + id;
    try {
      for (let tries = 0; tries < 60; tries++) {
        const status = tries === 0 && typeof session.status === "string" ? session.status : await sessionStatus(a, id, signal);
        if (status === "running") return handle;
        if (status === "failed" || status === "stopped" || status === "aborted" || status === "stopping")
          throw new Error("Vercel could not start the sandbox.");
        await new Promise(resolve => setTimeout(resolve, 1000));
        signal.throwIfAborted();
      }
      throw new Error("Vercel did not start the sandbox in time.");
    } catch (error) {
      await vercel.destroy(key, handle);
      throw error;
    }
  },
  async exec(key, handle, command, timeoutSeconds, signal) {
    const a = auth(key);
    const session = handle.split("/")[1] ?? "";
    const start = await sandboxJson(name, url(a, "/v2/sandboxes/sessions/" + session + "/cmd"),
      init(a, "POST", { command: "sh", args: ["-c", command] }), signal);
    const id = record(start.command).id;
    if (typeof id !== "string") throw new Error("Vercel returned no command.");
    const path = "/v2/sandboxes/sessions/" + session + "/cmd/" + id;
    let exitCode = 124;
    let note = "";
    try {
      const done = await sandboxJson(name, url(a, path, { wait: "true" }), init(a, "GET", undefined, timeoutSeconds * 1000), signal);
      const code = record(done.command).exitCode;
      exitCode = typeof code === "number" ? code : 1;
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes(slow)) throw error;
      note = "\nTimed out after " + timeoutSeconds + " seconds.";
      await sandboxFetch(name, url(a, path + "/kill"), init(a, "POST", { signal: 9 }, 15000), signal).catch(() => undefined);
    }
    const logs = await readLogs(a, session, id, signal);
    return { exitCode, stdout: logs.stdout, stderr: (logs.stderr + note).slice(0, maxOutput) };
  },
  async destroy(key, handle) {
    const a = auth(key);
    const signal = AbortSignal.timeout(30000);
    try {
      await sandboxFetch(name, url(a, "/v2/sandboxes/" + handle.split("/")[0], { projectId: a.project }), init(a, "DELETE"), signal);
    } catch (error) {
      if (error instanceof SandboxHttpError && error.status === 404) return;
      throw error;
    }
  },
};
