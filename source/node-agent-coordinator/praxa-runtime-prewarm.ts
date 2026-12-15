import { setTimeout, clearTimeout } from "node:timers";

/** Foreground preparation is best-effort; send still performs fresh admission checks. */
export function createPraxaRuntimePrewarm(options: {
  readonly prepare: (signal: AbortSignal) => Promise<unknown>;
  readonly assertCurrent: () => void;
  readonly signal: AbortSignal;
  readonly now?: () => number;
  readonly cooldownMs?: number;
  readonly timeoutMs?: number;
}) {
  const now = options.now ?? (() => performance.now());
  let disposed = false, lastAttempt = -Infinity;
  let flight: AbortController | undefined;
  const stop = () => flight?.abort();
  options.signal.addEventListener("abort", stop, { once: true });
  return {
    request(): void {
      if (disposed || flight || options.signal.aborted || now() - lastAttempt < (options.cooldownMs ?? 60_000)) return;
      try { options.assertCurrent(); } catch { return; }
      const controller = new AbortController(); flight = controller; lastAttempt = now();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 90_000);
      timer.unref();
      void Promise.resolve().then(() => {
        options.assertCurrent(); controller.signal.throwIfAborted();
        return options.prepare(controller.signal);
      }).catch(() => {
        // Preparation never changes message delivery or claims runtime readiness.
      }).finally(() => { clearTimeout(timer); if (flight === controller) flight = undefined; });
    },
    suspend: stop,
    dispose() { disposed = true; stop(); options.signal.removeEventListener("abort", stop); },
  };
}
