import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute } from "node:path";

// Shells for the side panel's Terminal tab. On macOS and Linux the shell runs under `script`, which gives it a
// real terminal (prompts, colors, line editing, full-screen programs) without a native module. The renderer
// chooses nothing about the process: not the program, its arguments or its folder; it only sends keystrokes
// and the window size.

import type { TerminalEvent, TerminalStart } from "../../shared/nullwright.js";

const maxSessions = 6;
const maxWrite = 64 * 1024;
// The boot script reports the shell's terminal device first, so resizes can reach it later.
const ttyMark = /\x1b\]777;nullwright-tty;([^\x07]*)\x07/;
// Keys that belong to this app, not to the user's shell.
export const privateEnv = /^(HINOKI_API_KEY|NOTHOLY_API_KEY|ELECTRON_.*|NODE_OPTIONS|VITE_.*|npm_.*)$/;

type Session = { child: ChildProcess; tty?: string | undefined; head: string; out: string; timer?: NodeJS.Timeout | undefined };

function size(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isInteger(value) && value >= 2 && value <= 500 ? value : fallback;
}

export function shellPath() {
  const fallback = process.platform === "darwin" ? "/bin/zsh" : "/bin/bash";
  const chosen = process.env.SHELL;
  return chosen && isAbsolute(chosen) && existsSync(chosen) ? chosen : existsSync(fallback) ? fallback : "/bin/sh";
}

export class Terminals {
  private readonly sessions = new Map<string, Session>();
  constructor(private readonly emit: (event: TerminalEvent) => void) {}

  start(cols?: unknown, rows?: unknown): TerminalStart {
    if (this.sessions.size >= maxSessions) throw new Error("Close a terminal tab first: " + maxSessions + " are open.");
    const id = randomUUID();
    const width = size(cols, 80), height = size(rows, 24);
    const env: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(process.env)) if (!privateEnv.test(key)) env[key] = value;
    Object.assign(env, { TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "Nullwright", LANG: env.LANG || "en_US.UTF-8" });
    let child: ChildProcess;
    const pty = process.platform !== "win32" && existsSync("/usr/bin/script");
    if (pty) {
      env.NW_SHELL = shellPath();
      env.NW_BOOT = `printf '\\033]777;nullwright-tty;%s\\007' "$(tty)"; stty rows ${height} cols ${width}; unset NW_BOOT; exec "$NW_SHELL" -il`;
      // Node's pipes are sockets, which macOS script refuses as input, so cat hands it a real pipe.
      // The group lets closing the tab end cat, script and the shell together.
      const run = process.platform === "darwin" ? 'cat | /usr/bin/script -q /dev/null /bin/sh -c "$NW_BOOT"'
        : 'cat | /usr/bin/script -qfec "/bin/sh -c \\"\\$NW_BOOT\\"" /dev/null';
      child = spawn("/bin/sh", ["-c", run], { cwd: homedir(), env, stdio: ["pipe", "pipe", "pipe"], detached: true });
    } else if (process.platform === "win32") {
      child = spawn("powershell.exe", ["-NoLogo"], { cwd: homedir(), env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    } else {
      child = spawn(shellPath(), ["-i"], { cwd: homedir(), env, stdio: ["pipe", "pipe", "pipe"] });
    }
    const session: Session = { child, head: "", out: "" };
    this.sessions.set(id, session);
    const flush = () => { session.timer = undefined; if (session.out) { this.emit({ id, data: session.out }); session.out = ""; } };
    const take = (chunk: string) => {
      if (pty && !session.tty && session.head.length < 4096) {
        session.head += chunk;
        const found = ttyMark.exec(session.head);
        if (!found && session.head.length < 4096) return;
        if (found && /^\/dev\/(ttys\d{1,4}|pts\/\d{1,5})$/.test(found[1]!)) session.tty = found[1];
        chunk = session.head.replace(ttyMark, ""); session.head = "x".repeat(4096);
      }
      session.out += chunk;
      // Batches output so a busy program doesn't flood the window with messages.
      session.timer ??= setTimeout(flush, 12);
    };
    child.stdout?.setEncoding("utf8"); child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", take); child.stderr?.on("data", take);
    child.stdin?.on("error", () => undefined);
    child.once("error", err => { flush(); this.emit({ id, data: "\r\nCould not start the shell: " + err.message + "\r\n" }); });
    child.once("close", code => {
      if (session.timer) clearTimeout(session.timer);
      // Output held back while waiting for the device report, such as an error from script itself.
      if (!session.tty && session.head.length < 4096) session.out += session.head;
      flush(); this.sessions.delete(id); this.emit({ id, exit: { code } });
    });
    return { id, pty };
  }

  write(id: unknown, data: unknown) {
    const session = typeof id === "string" ? this.sessions.get(id) : undefined;
    if (!session || typeof data !== "string" || !data || data.length > maxWrite) return;
    session.child.stdin?.write(data);
  }

  resize(id: unknown, cols: unknown, rows: unknown) {
    const session = typeof id === "string" ? this.sessions.get(id) : undefined;
    if (!session?.tty) return;
    const width = size(cols, 0), height = size(rows, 0);
    if (!width || !height) return;
    // Setting the size on the shell's terminal also signals the program in front to redraw.
    execFile(existsSync("/bin/stty") ? "/bin/stty" : "/usr/bin/stty", [process.platform === "darwin" ? "-f" : "-F", session.tty, "rows", String(height), "cols", String(width)],
      { timeout: 3000 }, () => undefined);
  }

  stop(id: unknown) {
    const session = typeof id === "string" ? this.sessions.get(id) : undefined;
    if (!session) return;
    const child = session.child;
    const signal = (name: NodeJS.Signals) => {
      try { if (child.pid && process.platform !== "win32") process.kill(-child.pid, name); else child.kill(name); } catch { /* already gone */ }
    };
    signal("SIGHUP");
    setTimeout(() => { if (child.exitCode === null && child.signalCode === null) signal("SIGKILL"); }, 2000).unref();
  }

  stopAll() { for (const id of [...this.sessions.keys()]) this.stop(id); }
}
