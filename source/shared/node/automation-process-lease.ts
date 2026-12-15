import { createHash } from "node:crypto";
import { createServer, type Server } from "node:net";
import { resolve } from "node:path";

export interface AutomationProcessLease {
  readonly port: number;
  isHeld(): boolean;
  release(): Promise<void>;
}

/** A kernel-owned claim. Process exit releases it; elapsed time never steals it. */
export function automationLeasePort(identity: string): number {
  const canonical = process.platform === "win32" ? resolve(identity).toLowerCase() : resolve(identity);
  return 40_000 + createHash("sha256").update(canonical).digest().readUInt32BE(0) % 20_000;
}

export async function tryAcquireAutomationProcessLease(identity: string): Promise<AutomationProcessLease | undefined> {
  const port = automationLeasePort(identity);
  const server = createServer(socket => socket.destroy());
  let held = false;
  const acquired = await new Promise<boolean>((resolve, reject) => {
    const error = (failure: NodeJS.ErrnoException) => {
      server.removeListener("listening", listening);
      if (failure.code === "EADDRINUSE" || failure.code === "EACCES") resolve(false);
      else reject(failure);
    };
    const listening = () => { server.removeListener("error", error); held = true; resolve(true); };
    server.once("error", error);
    server.once("listening", listening);
    // exclusive also disables shared handles in Node cluster workers.
    server.listen({ host: "127.0.0.1", port, exclusive: true });
  });
  if (!acquired) return undefined;
  server.on("error", () => { held = false; void closeServer(server); });
  server.unref();
  return { port, isHeld: () => held && server.listening, release: async () => { held = false; await closeServer(server); } };
}

function closeServer(server: Server): Promise<void> {
  if (!server.listening) return Promise.resolve();
  return new Promise(resolve => server.close(() => resolve()));
}

/** Serialize the complete read/modify/rename, including between app and worker. */
/** The lease stayed with another process for the whole wait; callers decide whether to retry, fail, or proceed. */
export class AutomationLeaseTimeoutError extends Error {
  constructor(readonly path: string) { super("Another Praxa process is still saving this file. Try again shortly."); this.name = "AutomationLeaseTimeoutError"; }
}

export async function withAutomationFileLock<T>(path: string, operation: () => Promise<T>, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<T> {
  const deadline = Date.now() + (options.timeoutMs ?? 30_000);
  let lease: AutomationProcessLease | undefined;
  while (lease == null) {
    options.signal?.throwIfAborted();
    lease = await tryAcquireAutomationProcessLease(`${path}.mutation-lock`);
    if (lease != null) break;
    if (Date.now() >= deadline) throw new AutomationLeaseTimeoutError(path);
    await new Promise<void>((resolve, reject) => {
      const abort = () => { clearTimeout(timer); reject(options.signal?.reason ?? new Error("File operation cancelled.")); };
      const timer = setTimeout(() => { options.signal?.removeEventListener("abort", abort); resolve(); }, 40);
      options.signal?.addEventListener("abort", abort, { once: true });
      if (options.signal?.aborted) abort();
    });
  }
  try { options.signal?.throwIfAborted(); return await operation(); }
  finally { await lease.release(); }
}
