import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statfsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { artexLocalUrl, artexSetupSteps, type ArtexSetup } from "../../shared/artex.js";

// Runs ARTEX's released Docker images on this machine. Nullwright downloads
// ARTEX's own Compose file for one pinned release and checks its hash, so no
// ARTEX code ships with Nullwright and the images are exactly that release.
export const artexRelease = {
  version: "0.7.2",
  commit: "1418228fc374b9df6bcb2fa1dded695571bf7ceb",
  sha256: "8fbe62759fa0ef17338a8f2d4634b5fbc1938ab784eaeb8cd2c0c4422e0b08c2",
};
export type Release = typeof artexRelease;
const composeUrl = (release: Release) => `https://raw.githubusercontent.com/BaaRai/ARTEX/${release.commit}/docker-compose.ghcr.yml`;
const project = "nullwright-artex";
/** ARTEX's single built-in account. */
export const artexAdmin = "ARTEX";
const setupToken = /Setup token for the \/setup page: ([0-9a-f]{32})/g;

type Vault = Pick<Electron.SafeStorage, "isEncryptionAvailable" | "encryptString" | "decryptString">;
type Secrets = { postgres: string; runner: string; admin: string };
export type Run = (command: string, args: string[], options: {
  cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; onLine?: ((line: string) => void) | undefined;
}) => Promise<{ code: number; output: string }>;
export type Host = {
  run: Run;
  /** Starts Docker Desktop when it is installed but not running. Resolves false when there is none to start. */
  startDocker(): Promise<boolean>;
  dockerPaths: string[];
  sleep(ms: number): Promise<void>;
  /** Free bytes where Docker keeps images. */
  freeBytes(): number;
};
/** ARTEX's images are about 2.3 GB compressed and unpack to several times that. */
const imageSpace = 10e9;

/** Spawns a command without a shell, streaming its lines and keeping the last 64 KB. */
export const spawnRun: Run = (command, args, { cwd, env, timeoutMs, onLine }) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "", partial = "";
  const take = (chunk: Buffer) => {
    const text = chunk.toString("utf8");
    output = (output + text).slice(-65536);
    const lines = (partial + text).split(/\r?\n|\r/);
    partial = lines.pop() ?? "";
    for (const line of lines) if (line.trim()) onLine?.(line);
  };
  child.stdout.on("data", take);
  child.stderr.on("data", take);
  const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
  child.on("error", err => { clearTimeout(timer); reject(err); });
  child.on("close", code => { clearTimeout(timer); if (partial.trim()) onLine?.(partial); resolve({ code: code ?? 1, output }); });
});

export const desktopHost: Host = {
  run: spawnRun,
  dockerPaths: process.platform === "win32"
    ? ["C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe"]
    : ["/usr/local/bin/docker", "/opt/homebrew/bin/docker", "/Applications/Docker.app/Contents/Resources/bin/docker",
      join(homedir(), ".docker/bin/docker"), join(homedir(), ".orbstack/bin/docker"), "/usr/bin/docker"],
  async startDocker() {
    if (process.platform === "darwin" && existsSync("/Applications/Docker.app")) {
      return (await spawnRun("/usr/bin/open", ["-g", "-a", "Docker"], { cwd: homedir(), env: { PATH: "/usr/bin:/bin" }, timeoutMs: 15000 })).code === 0;
    }
    if (process.platform === "win32" && existsSync("C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe")) {
      spawn("C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe", [], { detached: true, stdio: "ignore" }).unref();
      return true;
    }
    return false;
  },
  sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
  freeBytes() {
    // Docker Desktop keeps its disk image in the home folder; Docker Engine on Linux in /var/lib/docker.
    const where = process.platform === "linux" ? (existsSync("/var/lib/docker") ? "/var/lib/docker" : "/") : homedir();
    const stats = statfsSync(where);
    return stats.bavail * stats.bsize;
  },
};

class NeedsDocker extends Error {}

/** Lines shown in the progress panel never carry a secret. */
const shown = (line: string) => line.replace(/[0-9a-f]{32,}/gi, "…").replace(/\s+/g, " ").trim().slice(0, 200);

/**
 * ARTEX's isolation settings, pinned so neither a stray .env file in the install folder nor a changed default can
 * weaken them. Agent commands run only in disposable per-task workers behind a scope-limited egress proxy, tool
 * output stays framed as untrusted data, and nothing widens a worker: no extra host mounts, no /dev/kvm, no ADB
 * exemptions, no shared browser. Hostile targets (such as NebuSec's ArtexPot honeypots) aim to run code inside the
 * agent; with these settings that code lands in a throwaway worker that holds no keys and reaches only the scope.
 * An empty value means "off" for every switch here except ARTEX_UNTRUSTED_BOUNDARY, where empty means on.
 */
export const artexIsolation = {
  ARTEX_SANDBOX: "required",
  ARTEX_UNTRUSTED_BOUNDARY: "",
  ARTEX_SHARED_BROWSER: "",
  ARTEX_WORKER_EXTRA_BINDS: "",
  ARTEX_WORKER_EXTRA_BIND_ROOTS: "",
  ARTEX_WORKER_KVM: "",
  ARTEX_WORKER_KVM_GID: "",
  ARTEX_ADB_ENDPOINTS: "",
} as const;

export class ArtexServer {
  private readonly dir: string;
  private readonly statePath: string;
  private readonly vault: Vault;
  private readonly host: Host;
  private readonly release: Release;
  private progress: ArtexSetup = { state: "idle", step: 0, detail: "", log: [] };

  constructor(folder: string, vault: Vault, host: Host = desktopHost, release: Release = artexRelease) {
    this.release = release;
    this.dir = join(folder, "artex-server");
    this.statePath = join(this.dir, "nullwright.json");
    this.vault = vault;
    this.host = host;
  }

  /** Nullwright installed ARTEX here before. */
  get managed() { return existsSync(this.statePath); }
  get url() { return artexLocalUrl; }
  state(): ArtexSetup { return { ...this.progress, log: [...this.progress.log] }; }

  private secrets(): Secrets | undefined {
    try {
      const saved = JSON.parse(readFileSync(this.statePath, "utf8")) as { secrets?: unknown };
      if (typeof saved.secrets !== "string") return;
      const value = JSON.parse(this.vault.decryptString(Buffer.from(saved.secrets, "base64"))) as Partial<Secrets>;
      return typeof value.postgres === "string" && typeof value.runner === "string" && typeof value.admin === "string"
        ? value as Secrets : undefined;
    } catch { return; }
  }

  private saveSecrets(secrets: Secrets) {
    mkdirSync(this.dir, { recursive: true });
    const body = { version: this.release.version, secrets: this.vault.encryptString(JSON.stringify(secrets)).toString("base64") };
    writeFileSync(this.statePath + ".tmp", JSON.stringify(body), { mode: 0o600 });
    renameSync(this.statePath + ".tmp", this.statePath);
  }

  /** The admin password Nullwright created, for signing in again. */
  adminPassword() { return this.secrets()?.admin; }

  private report(step: number, detail: string) {
    this.progress = { ...this.progress, state: "running", step, detail };
  }
  private line(line: string) {
    const text = shown(line);
    if (text) this.progress = { ...this.progress, log: [...this.progress.log, text].slice(-12) };
  }

  /** A clean environment: the containers see only what Compose needs, never Nullwright's own keys. */
  private env(docker: string, secrets: Secrets): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
      PATH: [dirname(docker), "/Applications/Docker.app/Contents/Resources/bin", "/usr/local/bin", "/opt/homebrew/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(process.platform === "win32" ? ";" : ":"),
      HOME: homedir(),
      POSTGRES_USER: "artex", POSTGRES_DB: "artex", POSTGRES_PASSWORD: secrets.postgres,
      ARTEX_RUNNER_TOKEN: secrets.runner, ARTEX_IMAGE_TAG: this.release.version, ARTEX_BIND_ADDR: "127.0.0.1",
      ...artexIsolation,
    };
    for (const name of ["USER", "TMPDIR", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG", "SystemRoot", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramData"])
      if (process.env[name]) env[name] = process.env[name];
    return env;
  }

  private compose(docker: string, secrets: Secrets, args: string[], timeoutMs: number, onLine?: (line: string) => void) {
    return this.host.run(docker, ["compose", "-p", project, "-f", join(this.dir, "docker-compose.yml"), ...args],
      { cwd: this.dir, env: this.env(docker, secrets), timeoutMs, onLine });
  }

  /** A working Docker CLI and engine, starting Docker Desktop when needed. */
  private async docker(start = true): Promise<string | undefined> {
    const docker = this.host.dockerPaths.find(path => existsSync(path));
    if (!docker) throw new NeedsDocker("Docker is not installed. Install Docker Desktop, then click Set up again.");
    const env = { PATH: [dirname(docker), "/usr/bin", "/bin"].join(process.platform === "win32" ? ";" : ":"), HOME: homedir() };
    const ready = async () => (await this.host.run(docker, ["info", "--format", "{{.ServerVersion}}"], { cwd: homedir(), env, timeoutMs: 20000 }).catch(() => ({ code: 1 }))).code === 0;
    if (!await ready()) {
      if (!start) return;
      if (!await this.host.startDocker()) throw new NeedsDocker("Docker is installed but not running. Start Docker, then click Set up again.");
      this.report(1, "Starting Docker Desktop…");
      let up = false;
      for (let i = 0; i < 60 && !up; i++) { await this.host.sleep(3000); up = await ready(); }
      if (!up) throw new Error("Docker Desktop did not start within 3 minutes. Open it, wait until it is running, then try again.");
    }
    if ((await this.host.run(docker, ["compose", "version"], { cwd: homedir(), env, timeoutMs: 20000 })).code !== 0)
      throw new NeedsDocker("Docker Compose v2 is missing. Update Docker Desktop, then click Set up again.");
    return docker;
  }

  private async composeFile() {
    const path = join(this.dir, "docker-compose.yml");
    const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
    // Compose mounts these next to its file.
    mkdirSync(join(this.dir, "data"), { recursive: true });
    mkdirSync(join(this.dir, "keys"), { recursive: true });
    try { if (hash(readFileSync(path)) === this.release.sha256) return; } catch { /* Not downloaded yet. */ }
    let data: Buffer;
    try {
      const response = await fetch(composeUrl(this.release), { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error("HTTP " + response.status);
      data = Buffer.from(await response.arrayBuffer());
    } catch (err) { throw new Error("Could not download ARTEX " + this.release.version + " from GitHub (" + (err as Error).message + ")."); }
    if (hash(data) !== this.release.sha256) throw new Error("The downloaded ARTEX Compose file does not match release " + this.release.version + ", so it was not used.");
    writeFileSync(path, data, { mode: 0o644 });
  }

  private async healthy() {
    try {
      const response = await fetch(artexLocalUrl + "/api/health", { redirect: "error", signal: AbortSignal.timeout(3000) });
      return response.ok && (await response.json() as { ok?: unknown }).ok === true;
    } catch { return false; }
  }

  private async waitHealthy(seconds: number) {
    for (let i = 0; i < seconds / 2; i++) { if (await this.healthy()) return; await this.host.sleep(2000); }
    throw new Error("ARTEX did not answer at " + artexLocalUrl + " within " + Math.round(seconds / 60) + " minutes. Its logs are in Docker Desktop under " + project + ".");
  }

  private failure(result: { output: string }, what: string) {
    const last = result.output.split(/\r?\n/).map(shown).filter(Boolean).slice(-3).join(" ");
    if (/port is already allocated|address already in use/i.test(result.output))
      return new Error("Port 8787 or 8788 on this computer is already in use, so ARTEX cannot start. Close the program using it, then try again.");
    return new Error(what + (last ? ": " + last : "."));
  }

  /**
   * Confirms the running server really isolates agent commands: the panel runs with ARTEX_SANDBOX=required and
   * the runner that starts per-task workers is up. Otherwise the containers are stopped, so no test can run with
   * agent commands executing inside the panel next to ARTEX's database, keys and model credentials.
   * The panel's environment holds secrets: it is read here only to find that one setting and never logged.
   */
  private async verifyIsolation(docker: string, secrets: Secrets) {
    const id = (await this.compose(docker, secrets, ["ps", "-q", "artex"], 30000)).output.trim().split("\n")[0]?.trim();
    const inspected = id && /^[0-9a-f]{6,64}$/.test(id) ? await this.host.run(docker, ["inspect", "--format", "{{range .Config.Env}}{{println .}}{{end}}", id],
      { cwd: this.dir, env: this.env(docker, secrets), timeoutMs: 30000 }) : undefined;
    const sandboxed = inspected?.code === 0 && inspected.output.split("\n").some(line => line.trim() === "ARTEX_SANDBOX=required");
    const runner = (await this.compose(docker, secrets, ["ps", "--status", "running", "-q", "artex-runner"], 30000)).output.trim() !== "";
    if (sandboxed && runner) return;
    await this.compose(docker, secrets, ["stop"], 5 * 60000).catch(() => undefined);
    throw new Error(sandboxed
      ? "ARTEX's task sandbox runner is not running, so Nullwright stopped ARTEX rather than let it run tests without isolation. Start it again; if this repeats, check Docker's logs for artex-runner."
      : "ARTEX started without its task sandbox, so Nullwright stopped it. Agent commands would have run inside ARTEX itself, next to its database and keys.");
  }

  /** Creates ARTEX's admin account with the setup token ARTEX prints on first start. */
  private async initialize(docker: string, secrets: Secrets) {
    const status = await fetch(artexLocalUrl + "/api/auth/status", { redirect: "error", signal: AbortSignal.timeout(10000) })
      .then(r => r.json() as Promise<{ initialized?: unknown }>).catch(() => undefined);
    if (status?.initialized === true) return;
    let token: string | undefined;
    for (let i = 0; i < 20 && !token; i++) {
      const logs = await this.compose(docker, secrets, ["logs", "--no-color", "--no-log-prefix", "artex"], 30000);
      token = [...logs.output.matchAll(setupToken)].at(-1)?.[1];
      if (!token) await this.host.sleep(1500);
    }
    if (!token) throw new Error("ARTEX started but did not print its setup token, so the account could not be created.");
    const response = await fetch(artexLocalUrl + "/api/auth/init", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: secrets.admin, setup_token: token }),
    });
    if (!response.ok) throw new Error("ARTEX refused to create its account (HTTP " + response.status + ").");
  }

  /**
   * Installs and starts ARTEX, then signs in through `connect`. Runs in the
   * background; `state()` reports progress. Call only after the person agreed.
   */
  start(connect: (password: string) => Promise<unknown>): ArtexSetup {
    if (this.progress.state === "running") return this.state();
    this.progress = { state: "running", step: 1, detail: "Checking Docker…", log: [] };
    void this.install(connect).then(
      () => { this.progress = { ...this.progress, state: "done", step: artexSetupSteps.length, detail: "ARTEX " + this.release.version + " is running at " + artexLocalUrl + "." }; },
      err => { this.progress = { ...this.progress, state: "failed", detail: (err as Error).message, needsDocker: err instanceof NeedsDocker }; },
    );
    return this.state();
  }

  private async install(connect: (password: string) => Promise<unknown>) {
    if (!this.vault.isEncryptionAvailable()) throw new Error("Secure storage is unavailable, so ARTEX's passwords cannot be saved.");
    const docker = (await this.docker())!;
    this.report(2, "Downloading ARTEX " + this.release.version + "…");
    await this.composeFile();
    const fresh = (bytes: number) => randomBytes(bytes).toString("base64url");
    const secrets = this.secrets() ?? { postgres: fresh(24), runner: randomBytes(32).toString("hex"), admin: fresh(24) };
    this.saveSecrets(secrets);
    const ours = async () => (await this.compose(docker, secrets, ["ps", "-q", "artex"], 30000)).output.trim() !== "";
    if (await this.healthy() && !await ours())
      throw new Error("Another ARTEX server is already running at " + artexLocalUrl + ". Sign in to it with its own password instead.");
    // A pull that fills the disk fails halfway and can leave the computer short of space.
    const present = (await this.host.run(docker, ["image", "inspect", "ghcr.io/baarai/artex:" + this.release.version],
      { cwd: this.dir, env: this.env(docker, secrets), timeoutMs: 30000 })).code === 0;
    const free = this.host.freeBytes();
    if (!present && free < imageSpace)
      throw new Error("ARTEX's Docker images need about " + Math.round(imageSpace / 1e9) + " GB of free disk space, and this computer has " +
        (free / 1e9).toFixed(1) + " GB. Free up space, then try again.");
    this.report(3, "Pulling ARTEX images (a few GB the first time)…");
    const pulled = await this.compose(docker, secrets, ["--profile", "build-only", "pull"], 45 * 60000, line => this.line(line));
    if (pulled.code !== 0) throw this.failure(pulled, "Docker could not pull the ARTEX images");
    this.report(4, "Starting ARTEX…");
    const up = await this.compose(docker, secrets, ["up", "-d"], 10 * 60000, line => this.line(line));
    if (up.code !== 0) throw this.failure(up, "Docker could not start ARTEX");
    await this.waitHealthy(180);
    await this.verifyIsolation(docker, secrets);
    this.report(5, "Creating the ARTEX account and signing in…");
    await this.initialize(docker, secrets);
    await connect(secrets.admin);
  }

  /** Starts the installed server again, after Docker or the machine restarted. */
  async resume() {
    const secrets = this.secrets();
    if (!secrets) throw new Error("ARTEX was not set up by Nullwright on this machine.");
    if (await this.healthy()) return;
    const docker = (await this.docker())!;
    const up = await this.compose(docker, secrets, ["up", "-d"], 10 * 60000);
    if (up.code !== 0) throw this.failure(up, "Docker could not start ARTEX");
    await this.waitHealthy(180);
    await this.verifyIsolation(docker, secrets);
  }

  /** Stops the containers, keeping their data. */
  async stop() {
    const secrets = this.secrets();
    if (!secrets) throw new Error("ARTEX was not set up by Nullwright on this machine.");
    // Docker not running means the containers are already stopped.
    const docker = await this.docker(false);
    if (!docker) return;
    const stopped = await this.compose(docker, secrets, ["stop"], 5 * 60000);
    if (stopped.code !== 0) throw this.failure(stopped, "Docker could not stop ARTEX");
  }
}
