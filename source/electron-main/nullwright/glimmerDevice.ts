import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { agentLock } from "./agentLock.js";

export const glimmerBusy = "Glimmer is already in use by another local model. Finish that run before switching.";

// A second 30B allocation can exceed Metal's working set even if each model
// fits separately. The GPU is shared by the installed app and developer profiles.
export function reserveGlimmerDevice() {
  if (process.platform !== "darwin") return () => {};
  return agentLock(join(homedir(), "Library", "Application Support", "Nullwright"),
    "glimmer-device", glimmerBusy);
}

// Keep the context length. Bound the temporary prompt graph and disable the
// separate multi-prompt cache on the pinned single-slot llama.cpp runtime.
// Eight-bit attention state halves the KV allocation at the same context
// length. The pinned Metal server needs flash attention for quantized values.
export const glimmerBatches = [
  "--batch-size", "512", "--ubatch-size", "128", "--cache-ram", "0",
  "--flash-attn", "on", "--cache-type-k", "q8_0", "--cache-type-v", "q8_0",
];

const deviceHome = join(homedir(), "Library", "Application Support", "Nullwright");

// Hold the next slot while waiting for Metal, never the trainer lock. A
// background job or speculative picker start yields between attempts, so a
// queue of jobs cannot keep overtaking an interactive turn. Both locks are
// OS-released on exit. Older builds still share the original device lock.
export async function acquireDevice(signal?: AbortSignal, onStatus?: (text: string) => void,
                                    trainer?: { home: string; background: boolean }) {
  let next: (() => void) | undefined;
  let waiting = false;
  try {
    for (;;) {
      signal?.throwIfAborted();
      try {
        if (process.platform === "darwin") next ??= agentLock(deviceHome, "glimmer-next", glimmerBusy);
        const releaseTrainer = trainer && agentLock(trainer.home, "trainer", glimmerBusy);
        try {
          const release = reserveGlimmerDevice();
          return () => { try { release(); } finally { releaseTrainer?.(); } };
        } catch (error) {
          releaseTrainer?.();
          throw error;
        }
      } catch (error) {
        if (!signal || !(error instanceof Error) || error.message !== glimmerBusy) throw error;
        if (trainer?.background) { next?.(); next = undefined; }
        if (!waiting) onStatus?.("Waiting for the current local run to finish. You can stop this request.");
        waiting = true;
        await delay(next ? 250 : 750, undefined, { signal });
      }
    }
  } finally { next?.(); }
}
