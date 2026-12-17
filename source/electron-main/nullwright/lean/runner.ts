import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Host } from "../artexServer.js";
import type { Confirm } from "../agentTools.js";

/**
 * Runs Lean in a local Docker image that Nullwright builds from pinned sources: Debian by digest,
 * the Lean 4.37.0 release by SHA-256 and Plausible by commit and SHA-256. Every check runs in a
 * fresh container with no network, no mounts, a read-only filesystem, no capabilities, an
 * unprivileged user and CPU, memory, process and time limits, because a Lean file is a program:
 * `#eval` can run arbitrary code.
 */
const lean = {
  version: "4.37.0",
  amd64: { file: "lean-4.37.0-linux.tar.zst", sha256: "7b808df6098591a7f3ce1d473e7a6d55043683fc9fb35242db744ce871f25a43" },
  arm64: { file: "lean-4.37.0-linux_aarch64.tar.zst", sha256: "fa099aaa5180a3fe5ee9765eacab0db88f4c7c510b39fe01d03095643fef0483" },
};
const plausible = { commit: "a8bf4891aaf66ddc65658bd750547a9bf92d24e9", sha256: "480b62979b1c22db75e4fe603cdc41e62d8ca648a8f0a52d1463e6bfcaba515c" };
const debian = "debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e";

export const leanDockerfile = `# Built by Nullwright. Every download is pinned and checked.
# One step, so Lean is stored once: the release streams straight into tar (the archive is never saved),
# files only needed to compile native code (static libraries, LLVM, clang, editor indexes) are skipped,
# and the hash is checked before anything from the release runs.
FROM ${debian}
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
RUN set -eu; \\
    apt-get update; apt-get install -y --no-install-recommends ca-certificates curl zstd; \\
    case "$(uname -m)" in \\
      x86_64) f=${lean.amd64.file}; s=${lean.amd64.sha256} ;; \\
      aarch64) f=${lean.arm64.file}; s=${lean.arm64.sha256} ;; \\
      *) echo "Unsupported CPU: $(uname -m)"; exit 1 ;; \\
    esac; \\
    mkdir -p /opt/lean /opt/plausible; mkfifo /tmp/lean.pipe; \\
    sha256sum < /tmp/lean.pipe > /tmp/lean.sum & \\
    curl -fsSL "https://github.com/leanprover/lean4/releases/download/v${lean.version}/$f" | tee /tmp/lean.pipe \\
      | zstd -dc | tar -xf - -C /opt/lean --strip-components=1 \\
        --exclude='*.a' --exclude='*.ilean' --exclude='*/lib/libLLVM*' --exclude='*/lib/libclang*' \\
        --exclude='*/bin/lean4lean' --exclude='*/bin/con-leche' --exclude='*/bin/leanchecker-paranoid'; \\
    wait; \\
    if [ "$(cut -d' ' -f1 /tmp/lean.sum)" != "$s" ]; then echo "The Lean download does not match its SHA-256."; rm -rf /opt/lean; exit 1; fi; \\
    curl -fsSL -o /tmp/plausible.tgz "https://codeload.github.com/leanprover-community/plausible/tar.gz/${plausible.commit}"; \\
    echo "${plausible.sha256}  /tmp/plausible.tgz" | sha256sum -c -; \\
    tar -xzf /tmp/plausible.tgz -C /opt/plausible --strip-components=1; \\
    cd /opt/plausible; PATH=/opt/lean/bin:$PATH lake build Plausible; \\
    rm -rf /opt/lean/lib/lean/Lake /opt/lean/lib/lean/Lake.* /opt/lean/bin/lake; \\
    apt-get purge -y --auto-remove curl zstd ca-certificates; rm -rf /var/lib/apt/lists/* /tmp/*; \\
    useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin lean
COPY --chmod=0555 check.sh /usr/local/bin/nullwright-lean
ENV PATH=/opt/lean/bin:/usr/bin:/bin LEAN_PATH=/opt/plausible/.lake/build/lib/lean:/opt/lean/lib/lean
USER 10001
WORKDIR /tmp
ENTRYPOINT ["/usr/local/bin/nullwright-lean"]
`;

/** Reads the file from stdin and checks it. Lean's own limit is shorter than Nullwright's, so a slow file reports a timeout. */
export const leanEntry = `#!/bin/sh
set -eu
head -c ${200000} > /tmp/Check.lean
exec timeout -k 5 110 lean --json /tmp/Check.lean
`;

export const leanImage = "nullwright-lean:" + lean.version + "-" +
  createHash("sha256").update(leanDockerfile + leanEntry).digest("hex").slice(0, 12);

/** The image is about 3 GB; building it also writes a compressed copy of that layer, so it needs headroom. */
const buildSpace = 5e9;
const runTimeoutMs = 150000;

export type Feed = (command: string, args: string[], input: string, options: { env: NodeJS.ProcessEnv; timeoutMs: number; signal?: AbortSignal | undefined })
  => Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean }>;

/** Spawns a command without a shell, writes `input` to its stdin and collects at most 256 KB of each stream. */
export const spawnFeed: Feed = (command, args, input, { env, timeoutMs, signal }) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { cwd: homedir(), env, stdio: ["pipe", "pipe", "pipe"] });
  let stdout = "", stderr = "", timedOut = false;
  const cap = 262144;
  child.stdout.on("data", (c: Buffer) => { if (stdout.length < cap) stdout += c.toString("utf8"); });
  child.stderr.on("data", (c: Buffer) => { if (stderr.length < cap) stderr += c.toString("utf8"); });
  const stop = () => child.kill("SIGTERM");
  const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
  signal?.addEventListener("abort", stop, { once: true });
  child.stdin.on("error", () => undefined);
  child.stdin.end(input);
  child.on("error", err => { clearTimeout(timer); reject(err); });
  child.on("close", code => { clearTimeout(timer); signal?.removeEventListener("abort", stop); resolve({ code: code ?? 1, stdout, stderr, timedOut }); });
});

export type LeanRun = { ok: true; stdout: string } | { ok: false; reason: string };

export class LeanRunner {
  private building: Promise<string | undefined> | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly dir: string, private readonly host: Pick<Host, "run" | "dockerPaths" | "freeBytes">,
              private readonly feed: Feed = spawnFeed, private readonly exists: (path: string) => boolean = existsSync) {}

  /** Lean checks need Docker; without it the tools are not offered. */
  available() { return this.host.dockerPaths.some(path => this.exists(path)); }

  private env(docker: string): NodeJS.ProcessEnv {
    return { PATH: [dirname(docker), "/usr/bin", "/bin"].join(process.platform === "win32" ? ";" : ":"), HOME: homedir() };
  }

  /** The Docker binary once the image exists, or why there is none. Building asks the user first. */
  private async ready(confirm: Confirm, agent: string): Promise<{ docker: string } | { reason: string }> {
    const docker = this.host.dockerPaths.find(path => this.exists(path));
    if (!docker) return { reason: "Lean checks need Docker Desktop, which is not installed." };
    const env = this.env(docker);
    if ((await this.host.run(docker, ["info", "--format", "{{.ServerVersion}}"], { cwd: homedir(), env, timeoutMs: 20000 }).catch(() => ({ code: 1 }))).code !== 0)
      return { reason: "Docker is not running. Ask the user to start Docker Desktop, then try again." };
    if ((await this.host.run(docker, ["image", "inspect", "--format", "{{.Id}}", leanImage], { cwd: homedir(), env, timeoutMs: 20000 })).code === 0) return { docker };
    const failed = await (this.building ??= this.build(docker, confirm, agent).finally(() => { this.building = undefined; }));
    return failed ? { reason: failed } : { docker };
  }

  /** Resolves to a reason when the image could not be built. */
  private async build(docker: string, confirm: Confirm, agent: string): Promise<string | undefined> {
    const free = this.host.freeBytes();
    if (free < buildSpace)
      return "Installing Lean needs about 5 GB of free disk space; this computer has " + (free / 1e9).toFixed(1) + " GB. Ask the user to free some space.";
    const allowed = await confirm({
      message: agent + " wants to install the Lean 4 checker",
      detail: "Nullwright will build a local Docker image with Lean " + lean.version + " and the Plausible test library. " +
        "It downloads about 660 MB, uses about 3 GB of disk and takes several minutes. " +
        "Checks then run offline in a locked-down container with no access to your files or network.",
      label: "Install",
      scope: { id: "lean-install", title: "Install the Lean 4 checker" },
    });
    if (!allowed) return "The user did not allow installing Lean. Answer without Lean checks.";
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(join(this.dir, "Dockerfile"), leanDockerfile);
    writeFileSync(join(this.dir, "check.sh"), leanEntry, { mode: 0o755 });
    // Build on this machine's own engine: the builder named after the current context. A selected
    // cloud builder (Docker Build Cloud) would send the build elsewhere, or fail when signed out.
    const env = this.env(docker);
    const context = (await this.host.run(docker, ["context", "show"], { cwd: homedir(), env, timeoutMs: 20000 })).output.trim();
    const builder = /^[A-Za-z0-9._-]{1,100}$/.test(context) ? context : "default";
    const built = await this.host.run(docker, ["build", "--builder", builder, "--tag", leanImage, this.dir], { cwd: this.dir, env, timeoutMs: 40 * 60000 });
    if (built.code === 0) return;
    const tail = built.output.split("\n").map(l => l.trim()).filter(Boolean).slice(-6).join("\n");
    return "Installing Lean failed:\n" + tail;
  }

  /** Checks one Lean file. One check runs at a time, so parallel calls cannot exhaust memory. */
  run(source: string, confirm: Confirm, agent: string, signal?: AbortSignal): Promise<LeanRun> {
    const next = this.queue.then(() => this.runNow(source, confirm, agent, signal));
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async runNow(source: string, confirm: Confirm, agent: string, signal?: AbortSignal): Promise<LeanRun> {
    if (signal?.aborted) return { ok: false, reason: "The reply was stopped." };
    const state = await this.ready(confirm, agent);
    if ("reason" in state) return { ok: false, reason: state.reason };
    const name = "nullwright-lean-" + randomBytes(6).toString("hex");
    const args = ["run", "--rm", "-i", "--name", name, "--pull", "never",
      "--network", "none", "--read-only", "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=64m",
      "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--user", "10001:10001",
      "--pids-limit", "256", "--memory", "4g", "--memory-swap", "4g", "--cpus", "2", leanImage];
    const env = this.env(state.docker);
    const kill = () => this.host.run(state.docker, ["kill", name], { cwd: homedir(), env, timeoutMs: 20000 }).catch(() => undefined);
    signal?.addEventListener("abort", kill, { once: true });
    try {
      const result = await this.feed(state.docker, args, source, { env, timeoutMs: runTimeoutMs, signal });
      if (result.timedOut) { await kill(); return { ok: false, reason: "Lean took longer than " + runTimeoutMs / 1000 + " seconds. Simplify the definitions or check fewer examples." }; }
      if (signal?.aborted) return { ok: false, reason: "The reply was stopped." };
      // 124 or 137: Lean's own time limit inside the container.
      if (result.code === 124 || result.code === 137) return { ok: false, reason: "Lean ran out of time (110 seconds). Simplify the definitions or check fewer examples." };
      // Lean exits 1 when the file has errors; that is a normal answer.
      if (result.code !== 0 && result.code !== 1)
        return { ok: false, reason: "The Lean container failed (exit " + result.code + "): " + result.stderr.trim().split("\n").slice(-3).join(" ").slice(0, 500) };
      return { ok: true, stdout: result.stdout };
    } finally {
      signal?.removeEventListener("abort", kill);
    }
  }
}
