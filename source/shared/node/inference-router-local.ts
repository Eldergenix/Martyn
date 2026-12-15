import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, extname, isAbsolute, join, resolve } from "node:path";

import { isPrivateCredentialFile } from "./private-credential-file.js";

export interface LocalInferenceCliStatus {
  readonly installed: boolean;
  readonly authenticated: boolean;
  readonly executablePath: string | null;
}

function firstExecutable(candidates: readonly (string | undefined)[]): string | null {
  for (const candidate of candidates) {
    if (candidate == null || candidate.length === 0) continue;
    try { if (statSync(candidate).isFile()) return candidate; } catch {}
  }
  return null;
}

function executableCandidates(path: string | undefined): string[] {
  if (!path) return [];
  if (process.platform !== "win32" || extname(path).length > 0) return [path];
  return [".exe", ".com", ".cmd", ".bat", ".ps1", ""].map(extension => `${path}${extension}`);
}

function pathDirectories(): string[] {
  return (process.env.PATH ?? "").split(delimiter).map(directory => process.platform === "win32" ? directory.trim().replace(/^"(.*)"$/, "$1") : directory).filter(Boolean);
}

function pathCandidates(name: string): string[] {
  return pathDirectories().flatMap(directory => executableCandidates(join(directory, name)));
}

function localCliCandidates(name: "codex" | "claude", override: string | undefined, localDirectory: readonly string[]): string[] {
  const home = homedir();
  return [
    ...executableCandidates(override),
    ...executableCandidates(join(home, ".local", "bin", name)),
    ...executableCandidates(join(home, ...localDirectory, name)),
    ...pathCandidates(name),
    ...(process.platform === "win32"
      ? executableCandidates(join(process.env.APPDATA || join(home, "AppData", "Roaming"), "npm", name))
      : [`/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`]),
  ];
}

export function resolveCodexCliPath(): string | null {
  return firstExecutable(localCliCandidates("codex", process.env.CODEX_PATH, [".codex", "bin"]));
}

export function resolveClaudeCodeCliPath(): string | null {
  const candidates = localCliCandidates("claude", process.env.CLAUDE_CODE_PATH, [".claude", "local"]);
  if (process.platform !== "win32") return firstExecutable(candidates);
  for (const candidate of candidates) {
    if (firstExecutable([candidate]) == null) continue;
    const extension = extname(candidate).toLowerCase();
    if (extension === "" || extension === ".cmd" || extension === ".bat" || extension === ".ps1") {
      // npm's Windows shims cannot be passed to spawn without a shell. Give the
      // SDK the JavaScript entry point instead; its Node invocation uses argv.
      const directory = dirname(candidate);
      const entry = firstExecutable([
        join(directory, "node_modules", "@anthropic-ai", "claude-code", "cli.js"),
        join(directory, "..", "@anthropic-ai", "claude-code", "cli.js"),
      ]);
      if (entry != null) return resolve(entry);
      continue;
    }
    // Windows paths are case insensitive, while the SDK's JavaScript extension
    // check is case sensitive. Normalize only script extensions for its dispatch.
    if ([".js", ".mjs", ".jsx", ".ts", ".tsx"].includes(extension)) return resolve(candidate.slice(0, -extension.length) + extension);
    if (extension === ".exe" || extension === ".com") return resolve(candidate);
  }
  return null;
}

export function resolveWindowsNodePath(claudePath: string): string | null {
  if (process.platform !== "win32") return null;
  // Electron's RunAsNode fuse may be disabled. Only reuse our executable when
  // the coordinator is already running in a standalone Node process.
  if (process.versions.electron == null) return process.execPath;
  const directory = dirname(claudePath);
  const home = homedir();
  const systemDrive = process.env.SystemDrive || "C:";
  const candidates = [
    join(directory, "node.exe"),
    // The global npm shim uses its adjacent node.exe when one is installed.
    join(directory, "..", "..", "..", "node.exe"),
    join(directory, "..", "..", ".bin", "node.exe"),
    ...pathDirectories().filter(isAbsolute).map(path => join(path, "node.exe")),
    ...(process.env.NVM_SYMLINK ? [join(process.env.NVM_SYMLINK, "node.exe")] : []),
    ...(process.env.VOLTA_HOME ? [join(process.env.VOLTA_HOME, "bin", "node.exe")] : []),
    ...[process.env.ProgramW6432, process.env.ProgramFiles || join(`${systemDrive}\\`, "Program Files"), process.env["ProgramFiles(x86)"]].filter((path): path is string => path != null && path.length > 0).map(path => join(path, "nodejs", "node.exe")),
    join(process.env.LOCALAPPDATA || join(home, "AppData", "Local"), "Programs", "nodejs", "node.exe"),
  ];
  return firstExecutable(candidates.filter(isAbsolute));
}

function hasUsableCodexLogin(path: string): boolean {
  try {
    if (!isPrivateCredentialFile(path)) return false;
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Record<string, any>;
    return parsed.auth_mode === "chatgpt"
      && typeof parsed.tokens?.access_token === "string" && parsed.tokens.access_token.length > 0
      && typeof parsed.tokens?.refresh_token === "string" && parsed.tokens.refresh_token.length > 0
      && typeof parsed.tokens?.id_token === "string" && parsed.tokens.id_token.length > 0
      && typeof parsed.tokens?.account_id === "string" && parsed.tokens.account_id.length > 0;
  } catch { return false; }
}

export function getLocalInferenceCliStatus(): { readonly codex: LocalInferenceCliStatus; readonly "claude-code": LocalInferenceCliStatus } {
  const home = homedir();
  const codexPath = resolveCodexCliPath();
  const claudePath = resolveClaudeCodeCliPath();
  const codexAuthPath = join(process.env.CODEX_HOME?.trim() || join(home, ".codex"), "auth.json");
  const hasCodexAuthFile = existsSync(codexAuthPath);
  const hasCodexLogin = hasUsableCodexLogin(codexAuthPath);
  return {
    // Codex inference is a Praxa-owned HTTP transport authenticated by the
    // existing Codex login. The CLI binary is not in the request path.
    codex: { installed: hasCodexAuthFile, authenticated: hasCodexLogin, executablePath: codexPath },
    "claude-code": { installed: claudePath != null, authenticated: existsSync(join(home, ".claude", ".credentials.json")) || (process.env.ANTHROPIC_API_KEY?.length ?? 0) > 0, executablePath: claudePath },
  };
}
