import type { SandboxProvider } from "../../../shared/sandboxCredentials.js";

/** A saved sandbox key, as Settings → Sandboxes stores it. tokenId is Modal's token ID. */
export type SandboxKey = { secret: string; tokenId?: string };

export type CreateOptions = {
  /** Outbound internet access. The user approved this value before create is called. */
  internet: boolean;
  /** The sandbox should stop by itself after this many minutes, as a cost guard. */
  minutes: number;
  /** Report an allocated resource before readiness polling so the owner can clean it up on failure. */
  onAllocated?: (id: string) => void;
};

export type ExecResult = { exitCode: number; stdout: string; stderr: string };

/**
 * One sandbox provider, called only from the Electron main process with the
 * user's own key. Adapters use fetch and never log keys, commands or output.
 */
export interface SandboxAdapter {
  provider: SandboxProvider;
  /** False when the provider cannot turn off outbound internet for a sandbox. */
  blocksInternet: boolean;
  /** Starts a Linux sandbox and returns the provider's sandbox ID once it accepts commands. */
  create(key: SandboxKey, options: CreateOptions, signal: AbortSignal): Promise<string>;
  /** Runs one shell command (sh -c) and waits for it to finish or time out. */
  exec(key: SandboxKey, id: string, command: string, timeoutSeconds: number, signal: AbortSignal): Promise<ExecResult>;
  /** Stops and deletes the sandbox. Must not throw when it is already gone. */
  destroy(key: SandboxKey, id: string): Promise<void>;
}
