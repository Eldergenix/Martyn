import { DurableObject } from "cloudflare:workers";

// Nullwright sandbox Worker: bearer-token JSON API over one Durable Object +
// container per sandbox. Not compiled by the Nullwright app (.mts keeps the
// app tsconfig glob **/*.ts away from it).

const ID = /^nw-[a-f0-9]{32}$/;
const MAX_BODY = 64 * 1024;
const MAX_OUTPUT = 1024 * 1024;
const MAX_MINUTES = 360; // Containers cap the inactivity timeout at 6 hours.

interface Env { SANDBOX: DurableObjectNamespace<Sandbox>; NULLWRIGHT_TOKEN: string }
type ExecResult = { exitCode: number; stdout: string; stderr: string };

export class Sandbox extends DurableObject<Env> {
  private box(): Container {
    if (!this.ctx.container) throw new Error("Container attachment is unavailable");
    return this.ctx.container;
  }

  /** Starts the container, waits until it runs commands, and arms the absolute lifetime. */
  async start(internet: boolean, minutes: number): Promise<void> {
    const box = this.box();
    const lifetimeMs = Math.min(Math.max(Math.floor(minutes), 1), MAX_MINUTES) * 60_000;
    // enableInternet is fixed when the container starts, so each sandbox has its own setting.
    if (!box.running) box.start({ image: box.images.sandbox, instance: "lite", enableInternet: internet });
    await box.setInactivityTimeout(lifetimeMs);
    await this.ctx.storage.put("live", true);
    await this.ctx.storage.setAlarm(Date.now() + lifetimeMs);
    for (let attempt = 0; ; attempt++) {
      try { await (await box.exec(["true"])).output(); return; }
      catch (error) {
        if (attempt >= 20) { await this.destroyAll(); throw error; }
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
  }

  async exec(command: string, timeoutSeconds: number): Promise<ExecResult | null> {
    if (!(await this.ctx.storage.get("live"))) return null;
    const box = this.box();
    if (!box.running) return null;
    const abort = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; abort.abort(); }, timeoutSeconds * 1000);
    try {
      const process = await box.exec(["sh", "-c", command], { cwd: "/workspace", signal: abort.signal });
      const output = await process.output();
      const decoder = new TextDecoder();
      return {
        exitCode: output.exitCode,
        stdout: decoder.decode(output.stdout.subarray(0, MAX_OUTPUT)),
        stderr: decoder.decode(output.stderr.subarray(0, MAX_OUTPUT)),
      };
    } catch (error) {
      if (!timedOut) throw error;
      return { exitCode: 124, stdout: "", stderr: "Command timed out after " + timeoutSeconds + " seconds." };
    } finally { clearTimeout(timer); }
  }

  async destroyAll(): Promise<void> {
    const box = this.box();
    if (box.running) await box.destroy();
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  async alarm(): Promise<void> { await this.destroyAll(); }
}

const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
const fail = (status: number, message: string) => json({ error: message }, status);

async function authorized(request: Request, token: string): Promise<boolean> {
  const header = request.headers.get("Authorization") ?? "";
  if (!token || !header.startsWith("Bearer ")) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([header.slice(7), token].map(value =>
    crypto.subtle.digest("SHA-256", encoder.encode(value))));
  return crypto.subtle.timingSafeEqual(a, b);
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_BODY) return null;
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  try {
    const value = JSON.parse(text || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

export default {
  async fetch(request, env): Promise<Response> {
    if (!(await authorized(request, env.NULLWRIGHT_TOKEN))) return fail(401, "Unauthorized");
    const path = new URL(request.url).pathname;
    const route = /^\/sandboxes(?:\/([^/]+?)(\/exec)?)?$/.exec(path);
    if (!route) return fail(404, "Not found");
    const [, id, exec] = route;
    try {
      if (!id) {
        if (request.method !== "POST") return fail(405, "Method not allowed");
        const body = await readJson(request);
        if (!body) return fail(400, "Invalid body");
        const minutes = Number(body.minutes);
        if (typeof body.internet !== "boolean" || !Number.isFinite(minutes) || minutes < 1) return fail(400, "Invalid body");
        const name = "nw-" + [...crypto.getRandomValues(new Uint8Array(16))].map(n => n.toString(16).padStart(2, "0")).join("");
        await env.SANDBOX.getByName(name).start(body.internet, minutes);
        return json({ id: name }, 201);
      }
      if (!ID.test(id)) return fail(400, "Invalid sandbox id");
      const sandbox = env.SANDBOX.getByName(id);
      if (exec) {
        if (request.method !== "POST") return fail(405, "Method not allowed");
        const body = await readJson(request);
        const timeout = Number(body?.timeoutSeconds);
        if (!body || typeof body.command !== "string" || !body.command || !Number.isFinite(timeout) || timeout < 1)
          return fail(400, "Invalid body");
        const result = await sandbox.exec(body.command, Math.min(timeout, 900));
        return result ? json(result) : fail(404, "Sandbox not found");
      }
      if (request.method !== "DELETE") return fail(405, "Method not allowed");
      await sandbox.destroyAll();
      return new Response(null, { status: 204 });
    } catch (error) {
      console.error({ event: "sandbox.failed", path: route[1] ? "/sandboxes/:id" : path, error: String(error) });
      return fail(500, "Sandbox request failed");
    }
  },
} satisfies ExportedHandler<Env>;
