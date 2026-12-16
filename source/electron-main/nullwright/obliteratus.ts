import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { obliterationRepo, type Obliteration } from "../../shared/nullwright.js";

type Spawn = typeof spawn;
type Options = {
  folder: string;
  emit: (run: Obliteration) => void;
  /** Hugging Face token for gated base models, if the user saved one. */
  token?: () => Promise<string | undefined>;
  spawn?: Spawn;
};

const installHint = "Install the OBLITERATUS CLI (github.com/elder-plinius/OBLITERATUS) so `obliteratus` is on your PATH, or set OBLITERATUS_BIN.";
const tailLength = 4000;

// GUI launches on macOS inherit a minimal PATH. Python tool installers put
// console scripts in these user and Homebrew folders.
function searchPath() {
  const home = homedir();
  const extra = [join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", join(home, ".cargo", "bin")];
  return [...new Set([...(process.env.PATH ?? "").split(delimiter), ...extra].filter(Boolean))].join(delimiter);
}

function lastLine(output: string) {
  const lines = output.replace(/\x1b\[[0-9;]*m/g, "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  return (lines.at(-1) ?? "").slice(0, 240);
}

/**
 * Runs `obliteratus obliterate` on an open-weight Hugging Face model, then
 * reloads the saved checkpoint with `obliteratus verify-checkpoint`. A run
 * counts as succeeded only when both commands exit 0 and the metadata exists.
 */
export class Obliterations {
  private readonly path: string;
  private readonly root: string;
  private readonly runs: Record<string, Obliteration>;
  private readonly active = new Map<string, ChildProcess>();
  private readonly cancelled = new Set<string>();
  private readonly options: Options;

  constructor(options: Options) {
    this.options = options;
    this.path = join(options.folder, "obliterations.json");
    this.root = join(options.folder, "obliteratus");
    let saved: Record<string, Obliteration> = {};
    try {
      const parsed = JSON.parse(readFileSync(this.path, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) saved = parsed;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") saved = {};
    }
    this.runs = {};
    for (const [repo, run] of Object.entries(saved)) {
      if (!obliterationRepo.test(repo) || !run || typeof run !== "object" || run.repo !== repo) continue;
      // A process cannot outlive the app that started it.
      this.runs[repo] = run.status === "running"
        ? { ...run, status: "failed", finishedAt: run.startedAt, detail: "Interrupted when Nullwright closed." }
        : run;
    }
  }

  list(): Obliteration[] {
    return Object.values(this.runs).sort((a, b) => b.startedAt - a.startedAt);
  }

  private update(repo: string, run: Obliteration) {
    this.runs[repo] = run;
    try {
      mkdirSync(this.options.folder, { recursive: true });
      writeFileSync(this.path + ".tmp", JSON.stringify(this.runs), { mode: 0o600 });
      renameSync(this.path + ".tmp", this.path);
    } catch { /* The in-memory state still reaches the window. */ }
    this.options.emit(run);
    return run;
  }

  private command() {
    const bin = process.env.OBLITERATUS_BIN?.trim();
    return bin || "obliteratus";
  }

  private async invoke(repo: string, args: string[]) {
    const token = await this.options.token?.();
    const child = (this.options.spawn ?? spawn)(this.command(), args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, PATH: searchPath(), PYTHONUNBUFFERED: "1", NO_COLOR: "1", ...(token && { HF_TOKEN: token }) },
    });
    this.active.set(repo, child);
    let output = "";
    const collect = (chunk: Buffer) => { output = (output + chunk.toString("utf8")).slice(-tailLength); };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    return await new Promise<{ code: number | null; output: string; missing: boolean }>(resolve => {
      child.once("error", err => resolve({ code: null, output, missing: (err as NodeJS.ErrnoException).code === "ENOENT" }));
      child.once("close", code => resolve({ code, output, missing: false }));
    }).finally(() => this.active.delete(repo));
  }

  start(repo: string): Obliteration {
    if (typeof repo !== "string" || !obliterationRepo.test(repo)) throw new Error("OBLITERATUS needs an open-weight Hugging Face model.");
    if (this.active.has(repo) || this.runs[repo]?.status === "running") throw new Error("OBLITERATUS is already running on this model.");
    const output = join(this.root, repo.replace("/", "--"));
    this.cancelled.delete(repo);
    const run = this.update(repo, { repo, status: "running", startedAt: Date.now(), detail: "Obliterating refusal directions…", output });
    void this.pipeline(run);
    return run;
  }

  private async pipeline(run: Obliteration) {
    const { repo } = run;
    const finish = (status: "succeeded" | "failed", detail: string) =>
      this.update(repo, { ...run, status, detail, finishedAt: Date.now() });
    try {
      mkdirSync(run.output!, { recursive: true });
      const abliterate = await this.invoke(repo, ["obliterate", repo, "--method", "advanced", "--output-dir", run.output!, "--record-reference"]);
      if (this.cancelled.has(repo)) return finish("failed", "Cancelled.");
      if (abliterate.missing) return finish("failed", "OBLITERATUS is not installed. " + installHint);
      if (abliterate.code !== 0) return finish("failed", lastLine(abliterate.output) || "OBLITERATUS exited with code " + abliterate.code + ".");
      if (!existsSync(join(run.output!, "abliteration_metadata.json"))) return finish("failed", "The run finished without saving a checkpoint.");

      this.update(repo, { ...run, detail: "Verifying the saved checkpoint…" });
      const verify = await this.invoke(repo, ["verify-checkpoint", run.output!]);
      if (this.cancelled.has(repo)) return finish("failed", "Cancelled.");
      if (verify.code === 0) return finish("succeeded", "Obliterated and verified.");
      return finish("failed", verify.code === 3 ? "The saved checkpoint failed verification." : lastLine(verify.output) || "Verification could not run.");
    } catch (err) {
      return finish("failed", err instanceof Error ? err.message : "OBLITERATUS failed.");
    } finally {
      this.cancelled.delete(repo);
    }
  }

  cancel(repo: string) {
    const child = this.active.get(repo);
    if (!child) return;
    this.cancelled.add(repo);
    child.kill("SIGTERM");
  }

  stopAll() { for (const repo of this.active.keys()) this.cancel(repo); }
}
