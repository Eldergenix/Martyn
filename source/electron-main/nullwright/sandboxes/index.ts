import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { sandboxProviders, type SandboxProvider } from "../../../shared/sandboxCredentials.js";
import { record, untrusted, type AgentTools, type Confirm } from "../agentTools.js";
import type { SandboxAdapter, SandboxKey } from "./types.js";
import { baseten } from "./baseten.js";
import { cloudflare } from "./cloudflare.js";
import { daytona } from "./daytona.js";
import { deepinfra } from "./deepinfra.js";
import { e2b } from "./e2b.js";
import { modal } from "./modal.js";
import { vercel } from "./vercel.js";

export const adapters: Record<SandboxProvider, SandboxAdapter> = { e2b, daytona, modal, deepinfra, vercel, cloudflare, baseten };
// Providers whose API Nullwright cannot reach without an SDK it does not ship.
const unavailable = new Set<SandboxProvider>(["modal"]);

type Vault = Pick<Electron.SafeStorage, "decryptStringAsync">;
const perReply = 3, lifetimeMinutes = 30, maxTimeout = 300;

/** Reads a key saved on Settings → Sandboxes. Only the main process calls this, for an approved sandbox. */
export async function readSandboxKey(folder: string, vault: Vault, provider: SandboxProvider): Promise<SandboxKey | undefined> {
  const path = join(folder, "sandbox-keys", provider + ".enc");
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return;
  try {
    const { result } = await vault.decryptStringAsync(readFileSync(path));
    const saved = record(JSON.parse(result));
    if (typeof saved.secret !== "string" || !saved.secret) return;
    return { secret: saved.secret, ...(typeof saved.tokenId === "string" && saved.tokenId && { tokenId: saved.tokenId }) };
  } catch { return; }
}

/** Providers with a saved key and a working adapter, in Settings order. */
export function savedProviders(folder: string): SandboxProvider[] {
  return (Object.keys(sandboxProviders) as SandboxProvider[]).filter(provider => !unavailable.has(provider) &&
    (statSync(join(folder, "sandbox-keys", provider + ".enc"), { throwIfNoEntry: false })?.size ?? 0) > 0);
}

type Started = { provider: SandboxProvider; id: string; key: SandboxKey; internet: boolean };
export type SandboxOptions = { folder: string; vault: Vault; confirm: Confirm; agent: string; adapters?: Record<SandboxProvider, SandboxAdapter> };

/** Sandbox tools for one reply. Every sandbox it starts is deleted when the reply ends. */
export function sandboxTools({ folder, vault, confirm, agent, adapters: table = adapters }: SandboxOptions): AgentTools | undefined {
  const providers = savedProviders(folder);
  if (!providers.length) return;
  const started = new Map<string, Started>();
  const stopping = new Set<Promise<void>>();
  let count = 0;
  let closed = false;

  function stop(name: string) {
    const box = started.get(name);
    if (!box) return Promise.resolve();
    started.delete(name);
    const done = table[box.provider].destroy(box.key, box.id).catch(() => undefined);
    stopping.add(done);
    return done.finally(() => stopping.delete(done));
  }

  async function create(input: Record<string, unknown>, signal?: AbortSignal) {
    const provider = (typeof input.provider === "string" ? input.provider : providers[0]) as SandboxProvider;
    if (!providers.includes(provider)) return "Choose one of: " + providers.join(", ") + ".";
    if (count >= perReply) return "This reply has already started " + perReply + " sandboxes.";
    const adapter = table[provider];
    const internet = input.internet === true || !adapter.blocksInternet;
    const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 300) : "";
    const ok = await confirm({
      message: agent + " wants to start a sandbox on " + sandboxProviders[provider] + (internet ? " with internet access." : " without internet access."),
      detail: [
        reason && "Reason: " + reason,
        "It runs on your " + sandboxProviders[provider] + " account and may cost money. It is deleted when this reply ends, or after " + lifetimeMinutes + " minutes.",
        internet && !adapter.blocksInternet && input.internet !== true ? sandboxProviders[provider] + " cannot turn internet access off." : "",
      ].filter(Boolean).join("\n\n"),
      label: internet ? "Start with internet" : "Start sandbox",
      // Allowing a provider with internet access also allows it without.
      scope: {
        id: "sandbox:" + provider + (internet ? ":internet" : ":offline"),
        title: "Start " + sandboxProviders[provider] + " sandboxes " + (internet ? "with" : "without") + " internet access",
        ...(!internet && { impliedBy: ["sandbox:" + provider + ":internet"] }),
      },
    });
    if (!ok) return "The user did not allow this sandbox. Do not ask again in this reply unless the user asks.";
    if (closed) return "The reply has ended.";
    const key = await readSandboxKey(folder, vault, provider);
    if (!key) return "The saved " + sandboxProviders[provider] + " key could not be read. The user can save it again in Settings → Sandboxes.";
    count++;
    const id = await adapter.create(key, { internet, minutes: lifetimeMinutes }, signal ?? AbortSignal.timeout(180000));
    const name = "sandbox-" + count;
    started.set(name, { provider, id, key, internet });
    if (closed) { await stop(name); return "The reply has ended."; }
    return "Started " + name + " on " + sandboxProviders[provider] + (internet ? " with" : " without") + " internet access. Run commands with sandbox_exec.";
  }

  async function exec(input: Record<string, unknown>, signal?: AbortSignal) {
    const box = typeof input.sandbox === "string" ? started.get(input.sandbox) : undefined;
    if (!box) return "No running sandbox has that name. Start one with sandbox_create.";
    if (typeof input.command !== "string" || !input.command.trim() || input.command.length > 20000) return "Give a shell command of up to 20,000 characters.";
    const timeout = Math.min(maxTimeout, Math.max(1, Math.floor(Number(input.timeout_seconds) || 60)));
    const result = await table[box.provider].exec(box.key, box.id, input.command, timeout, signal ?? AbortSignal.timeout((timeout + 30) * 1000));
    return untrusted("a sandbox", "sandbox_exec", "exit code " + result.exitCode + "\n--- stdout ---\n" + result.stdout + "\n--- stderr ---\n" + result.stderr);
  }

  return {
    tools: [{
      name: "sandbox_create",
      description: "Start a Linux sandbox in the cloud on the user's own account. The user must approve it. Ask for internet access only when the task needs it.",
      parameters: { type: "object", additionalProperties: false, required: ["internet", "reason"], properties: {
        provider: { type: "string", enum: providers, description: "Defaults to " + providers[0] + "." },
        internet: { type: "boolean", description: "Whether the sandbox may reach the internet." },
        reason: { type: "string", description: "One sentence the user sees: what the sandbox is for." },
      } },
    }, {
      name: "sandbox_exec",
      description: "Run one shell command (sh -c) in a sandbox you started and return its exit code, stdout and stderr.",
      parameters: { type: "object", additionalProperties: false, required: ["sandbox", "command"], properties: {
        sandbox: { type: "string", description: "The name sandbox_create returned, such as sandbox-1." },
        command: { type: "string" },
        timeout_seconds: { type: "integer", minimum: 1, maximum: maxTimeout, description: "Defaults to 60." },
      } },
    }, {
      name: "sandbox_stop",
      description: "Delete a sandbox you started. Sandboxes are also deleted when the reply ends.",
      parameters: { type: "object", additionalProperties: false, required: ["sandbox"], properties: { sandbox: { type: "string" } } },
    }],
    instruction: [
      "Sandbox tools start throwaway Linux sandboxes on the user's own " + providers.map(p => sandboxProviders[p]).join(", ") + " account" + (providers.length > 1 ? "s" : "") + ".",
      "Start one only when running code helps the user's request; each start needs their approval and may cost them money. Never put the user's secrets in a sandbox.",
    ].join("\n"),
    timeoutMs: name => name === "sandbox_exec" ? (maxTimeout + 60) * 1000 : 300000,
    async call(name, args, signal) {
      const input = record(args);
      try {
        if (name === "sandbox_create") return await create(input, signal);
        if (name === "sandbox_exec") return await exec(input, signal);
        if (name === "sandbox_stop") {
          if (typeof input.sandbox !== "string" || !started.has(input.sandbox)) return "No running sandbox has that name.";
          await stop(input.sandbox);
          return "Deleted " + input.sandbox + ".";
        }
        return "That sandbox tool is not available.";
      } catch (error) {
        return "The sandbox call failed: " + (error instanceof Error ? error.message : "unknown error");
      }
    },
    async close() {
      closed = true;
      await Promise.all([...[...started.keys()].map(stop), ...stopping]);
    },
  };
}
