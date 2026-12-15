// Installed Codex Qt and shell-label: presentation only, never shell execution.
// Keep the submitted command intact for identity and runtime dispatch.
export function toolCommandDisplay(source: string): string {
  const unwrap = (source: string): string => {
    let value = source.trim();
    let changed = true;
    while (changed) {
      changed = false;
      if (value.startsWith("$'") && value.endsWith("'")) {
        value = value.slice(2, -1).replace(/\\'/g, "'");
        changed = true;
        continue;
      }
      if (value.startsWith("'") && value.endsWith("'") || value.startsWith('"') && value.endsWith('"')) {
        const doubleQuoted = value.startsWith('"');
        value = value.slice(1, -1).replace(/'"'"'/g, "'");
        if (doubleQuoted) value = value.replace(/\\"/g, '"');
        changed = true;
      }
    }
    return value;
  };
  const trimPrompt = (source: string): string => {
    let value = source.trim().replace(/^\$\s+/, "");
    if (value.startsWith("'") && value.endsWith("'\"'\"")) value += "''";
    value = value.replace(/'"'"'/g, "'");
    while (value.startsWith("'") && value.endsWith("'") || value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1).trim();
    return value.trim();
  };
  const normalized = unwrap(trimPrompt(source));
  const wrapper = normalized.match(/^(?:\/bin\/zsh|\/bin\/bash|zsh|bash)\s+-lc\s+([\s\S]+)$/);
  if (wrapper) return trimPrompt(unwrap(wrapper[1] ?? ""));
  const retainedWrapper = source.match(/(?:\/bin\/zsh|\/bin\/bash|zsh|bash)\s+-lc\s+([\s\S]+)$/);
  return trimPrompt(retainedWrapper ? unwrap(retainedWrapper[1] ?? "") : normalized);
}

const SHELL_LABELS: Readonly<Record<string, string>> = {
  bash: "bash", "bash.exe": "bash", "git-bash.exe": "bash",
  cmd: "cmd", "cmd.exe": "cmd",
  powershell: "PowerShell", "powershell.exe": "PowerShell", pwsh: "PowerShell", "pwsh.exe": "PowerShell",
  sh: "sh", "sh.exe": "sh", zsh: "zsh", "zsh.exe": "zsh"
};

/** Identify only the supplied first executable, never the host platform. */
export function toolShellLabel(command: string): string {
  let source = command.trim();
  const quoted = source.match(/^(['"])(.*?)\1/);
  let executable: string | undefined;
  if (quoted?.[2]) {
    if (quoted[0].length === source.length) source = quoted[2].trim();
    else executable = quoted[2];
  }
  executable ??= source.match(/^\S+/)?.[0];
  const basename = executable?.split(/[/\\]/).at(-1)?.toLowerCase();
  return basename == null ? "Shell" : SHELL_LABELS[basename] ?? "Shell";
}
