type DispatchResult = { handled: boolean; value?: unknown };
type RoutineHarness = {
  dispatch(method: string, raw: unknown, signal: AbortSignal): Promise<DispatchResult>;
  dispose(): void;
};

/** Scheduled spans both saved harnesses; individual chat operations retain their owner. */
export function combinePraxaRoutineHarnesses(platform: RoutineHarness, legacy: RoutineHarness): RoutineHarness {
  return {
    async dispatch(method, raw, signal) {
      if (["listAllAutomations", "listAllAutomationDefinitions", "getBackgroundAutomationStatus"].includes(method)) {
        const [native, retained] = await Promise.all([
          platform.dispatch(method, raw, signal), legacy.dispatch(method, raw, signal),
        ]);
        signal.throwIfAborted();
        if (!native.handled || !retained.handled) throw new Error("The complete cloud routine catalog could not be loaded.");
        if (method !== "getBackgroundAutomationStatus") {
          if (!Array.isArray(native.value) || !Array.isArray(retained.value)) throw new Error("The cloud routine catalog is invalid.");
          return { handled: true, value: [...native.value, ...retained.value] };
        }
        const statuses = [native.value, retained.value] as Array<{ activeRoutineCount: number; state: string }>;
        if (statuses.some(status => !status || !Number.isSafeInteger(status.activeRoutineCount) || status.activeRoutineCount < 0)) {
          throw new Error("The cloud routine status could not be confirmed.");
        }
        const activeRoutineCount = statuses.reduce((count, status) => count + status.activeRoutineCount, 0);
        const blocked = statuses.some(status => status.state === "blocked");
        return { handled: true, value: { enabled: activeRoutineCount > 0, managedBy: "praxa-cloud",
          state: blocked ? "blocked" : "waiting", activeRoutineCount,
          detail: blocked ? "Some saved routines have expired permission. Review them in Scheduled."
            : `${activeRoutineCount} active routines are saved in Praxa cloud. Each retains its own permission and run limits; scheduling continues while this desktop is closed.` } };
      }
      const result = await platform.dispatch(method, raw, signal);
      return result.handled ? result : legacy.dispatch(method, raw, signal);
    },
    dispose() { platform.dispose(); legacy.dispose(); },
  };
}
