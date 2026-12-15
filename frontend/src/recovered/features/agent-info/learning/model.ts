import { parseRoutedLearningState, type RoutedLearningOperation, type RoutedLearningState } from "../../../../../../source/shared/routed-learning";

export interface RoutedLearningSource {
  getState(args: { id: string }): Promise<unknown>;
  mutate(args: { id: string; operation: RoutedLearningOperation }): Promise<unknown>;
  subscribeTransport?(listener: (state: "connected" | "down") => void): () => void;
}

export interface RoutedLearningViewSnapshot {
  readonly state: RoutedLearningState | null;
  readonly pending: "loading" | "saving" | null;
  readonly error: string | null;
  /** A failed write/readback must be refreshed before reusing old selectors. */
  readonly needsRefresh: boolean;
}

export function createRoutedLearningController(options: { id: string; source: RoutedLearningSource; isCurrent(): boolean }) {
  let state: RoutedLearningState | null = null;
  let pending: RoutedLearningViewSnapshot["pending"] = null;
  let error: string | null = null;
  let needsRefresh = true;
  let opened = false;
  let disposed = false;
  let generation = 0;
  let unsubscribeTransport: (() => void) | undefined;
  const listeners = new Set<() => void>();
  let snapshot: RoutedLearningViewSnapshot = { state, pending, error, needsRefresh };
  const current = (requestGeneration: number) => !disposed && opened && generation === requestGeneration && options.isCurrent();
  const emit = () => {
    if (disposed) return;
    snapshot = { state, pending, error, needsRefresh };
    for (const listener of [...listeners]) listener();
  };
  const load = async () => {
    const reply = parseRoutedLearningState(await options.source.getState({ id: options.id }));
    if (reply == null) throw new Error("Learning returned a malformed state. Try refreshing.");
    return reply;
  };
  const refresh = async (): Promise<boolean> => {
    if (disposed || !opened || !options.isCurrent() || pending != null) return false;
    const requestGeneration = generation;
    pending = "loading";
    error = null;
    emit();
    try {
      const reply = await load();
      if (!current(requestGeneration)) return false;
      state = reply;
      needsRefresh = false;
      return true;
    } catch (cause) {
      if (current(requestGeneration)) {
        error = cause instanceof Error ? cause.message : String(cause);
        needsRefresh = true;
      }
      return false;
    } finally {
      if (current(requestGeneration)) { pending = null; emit(); }
    }
  };
  const onTransport = (transport: "connected" | "down") => {
    if (disposed) return;
    generation += 1;
    pending = null;
    state = null;
    needsRefresh = true;
    error = null;
    emit();
    if (transport === "connected" && opened) void refresh();
  };
  return {
    getSnapshot(): RoutedLearningViewSnapshot { return snapshot; },
    subscribe(listener: () => void): () => void {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    open(): void {
      if (disposed || opened) return;
      opened = true;
      generation += 1;
      unsubscribeTransport = options.source.subscribeTransport?.(onTransport);
      void refresh();
    },
    close(): void {
      opened = false;
      generation += 1;
      unsubscribeTransport?.();
      unsubscribeTransport = undefined;
      pending = null;
      needsRefresh = true;
      emit();
    },
    refresh,
    async mutate(operation: RoutedLearningOperation): Promise<boolean> {
      if (disposed || !opened || !options.isCurrent() || pending != null || needsRefresh || state == null) return false;
      const requestGeneration = generation;
      pending = "saving";
      error = null;
      emit();
      try {
        await options.source.mutate({ id: options.id, operation });
        if (!current(requestGeneration)) return false;
        // The authoritative readback includes concurrent synthesis and edits.
        const reply = await load();
        if (!current(requestGeneration)) return false;
        state = reply;
        needsRefresh = false;
        return true;
      } catch (cause) {
        if (current(requestGeneration)) {
          const detail = cause instanceof Error ? cause.message : String(cause);
          error = `${detail} Refresh before making another change.`;
          needsRefresh = true;
        }
        return false;
      } finally {
        if (current(requestGeneration)) { pending = null; emit(); }
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      opened = false;
      generation += 1;
      unsubscribeTransport?.();
      listeners.clear();
      state = null;
    }
  };
}

export type RoutedLearningController = ReturnType<typeof createRoutedLearningController>;
