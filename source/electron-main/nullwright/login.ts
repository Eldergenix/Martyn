import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, join, isAbsolute } from "node:path";
import type { LoginOptions, LoginProvider } from "../../shared/nullwright.js";
import { gatewayOptions } from "./gateways.js";
import { authorize, type Browser, type Grant } from "./oauth.js";
import { signInCLI } from "./subscriptions.js";
import type { Providers } from "./providers.js";

async function vendorLogin(provider: "cloudflare" | "huggingface", signal: AbortSignal,
                           open: Browser, showCode: (code: string) => void, endpoint?: string): Promise<Grant> {
  const cwd = await mkdtemp(join(tmpdir(), "nullwright-auth-"));
  const paths = (process.env.PATH || "").split(delimiter)
    .filter(dir => isAbsolute(dir) && !dir.endsWith(join("node_modules", ".bin")));
  paths.push(join(homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin");
  // Use an isolated HF login, never an unrelated active CLI profile or environment token.
  const env = { PATH: paths.join(delimiter), HOME: homedir(), SystemRoot: process.env.SystemRoot,
    USERPROFILE: process.env.USERPROFILE, HF_HOME: cwd, HF_TOKEN_PATH: join(cwd, "token"),
    HF_HUB_DISABLE_TELEMETRY: "1", PYTHONUNBUFFERED: "1" };
  const run = (bin: string, args: string[], device = false) => new Promise<string>((resolve, reject) => {
    const child = execFile(bin, args, { cwd, env, signal, timeout: 300000, maxBuffer: 64000, windowsHide: true },
      (error, output) => {
        if (!error) resolve(output.trim());
        else reject(new Error(error.code === "ENOENT" ? "Install " + bin + " to use browser sign-in."
          : "Sign-in did not complete. Check your " + bin + " version and access."));
      });
    child.stdin?.end();
    if (!device) return;
    let text = "", opened = false;
    const read = (chunk: Buffer) => {
      if (opened) return;
      text += chunk.toString();
      const match = text.match(/open (https:\/\/huggingface\.co\/\S+) in a browser and enter the code ([A-Za-z0-9-]{4,32})\./);
      const [, href, code] = match ?? [];
      if (!href || !code || signal.aborted) return;
      const url = URL.parse(href);
      if (url?.origin !== "https://huggingface.co") return;
      opened = true;
      showCode(code);
      void open(url.href).catch(() => { child.kill(); reject(new Error("Could not open the sign-in page.")); });
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
  });
  try {
    if (provider === "cloudflare") {
      const key = await run("cloudflared", ["access", "login", "--no-verbose", "--app", new URL(endpoint!).origin]);
      if (key.split(".").length !== 3) throw new Error("Cloudflare Access did not issue a session.");
      return { key };
    }
    await run("hf", ["auth", "login", "--format", "agent", "--force"], true);
    return { key: await run("hf", ["auth", "token"]) };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export function providerLogin(store: Providers, open: Browser, showCode: (code: string) => void) {
  let current: { provider: LoginProvider; task: AbortController; link?: string } | undefined;
  async function reopenClaude() {
    if (current?.provider !== "claude" || current.task.signal.aborted || !current.link)
      throw new Error("Claude Code hasn’t supplied a browser link. Wait a moment or cancel and retry.");
    try { await open(current.link); }
    catch { throw new Error("Could not open the Claude Code sign-in page. Check your default browser."); }
  }
  function cancel(provider?: LoginProvider) {
    if (!provider || current?.provider === provider) current?.task.abort();
  }
  async function signIn(provider: LoginProvider, options: LoginOptions = {}) {
    if (current) throw new Error("Finish or cancel the current sign-in first.");
    const task = new AbortController();
    const signal = AbortSignal.any([task.signal, AbortSignal.timeout(300000)]);
    current = { provider, task };
    try {
      if (provider === "claude" || provider === "codex") {
        await signInCLI(provider, signal, provider === "claude" ? url => {
          if (current?.task === task && !current.link) current.link = url;
        } : undefined);
        signal.throwIfAborted();
        const next = await store.refresh(provider);
        if (!next.connected) throw new Error(next.detail);
        return next;
      }
      if (!["openrouter","huggingface","cloudflare","litellm","vercel"].includes(provider))
        throw new Error("Browser sign-in is unavailable for this provider.");
      const client = provider === "vercel" ? process.env.NULLWRIGHT_VERCEL_CLIENT_ID || options.clientId?.trim()
        : provider === "huggingface" ? process.env.NULLWRIGHT_HF_CLIENT_ID : undefined;
      if (provider === "vercel" && !client) throw new Error("Enter the public Vercel App client ID first.");
      const gateway = provider === "litellm" || provider === "cloudflare" || provider === "vercel"
        ? gatewayOptions(provider, options.gateway, undefined, provider === "cloudflare") : undefined;
      const namespace = provider === "huggingface" ? options.namespace?.trim() ?? "" : "";
      const login = provider === "cloudflare" || (provider === "huggingface" && !client)
        ? await vendorLogin(provider, signal, open, showCode, gateway?.endpoint)
        : await authorize(provider, open, signal, { client, endpoint: gateway?.endpoint, dedicated: !!namespace, manageEndpoints: options.manageEndpoints });
      signal.throwIfAborted();
      return await store.saveLogin(provider, login, namespace, gateway, options.requiredModel, signal);
    } catch (error) {
      if (signal.aborted) throw new Error(task.signal.aborted ? "Sign-in cancelled." : "Sign-in timed out. Please try again.");
      if (error instanceof TypeError || error instanceof SyntaxError) throw new Error("Could not complete the provider’s sign-in flow.");
      throw error;
    } finally { current = undefined; }
  }
  return { signIn, cancel, reopenClaude };
}
