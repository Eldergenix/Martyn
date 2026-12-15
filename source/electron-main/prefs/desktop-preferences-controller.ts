import {
  parseDesktopPreferencesPatch,
  type DesktopPreferences,
  type DesktopPreferencesState,
} from "../../shared/desktop-preferences.js";

export interface DesktopPreferencesNativePorts {
  readonly app?: {
    readonly isPackaged: boolean;
    getLoginItemSettings(): { readonly openAtLogin: boolean; readonly status?: string };
    setLoginItemSettings(settings: { readonly openAtLogin: boolean }): void;
  };
  readonly powerSaveBlocker?: {
    start(type: "prevent-app-suspension"): number;
    stop(id: number): void;
    isStarted(id: number): boolean;
  };
  readonly notificationsSupported?: () => boolean;
  readonly platform?: string;
}

interface ActivityAgent {
  readonly id: string;
  readonly isRunning: boolean;
  readonly awaitingUserResponse?: unknown;
}

/** Native preferences use the same persisted store as the rest of the desktop. */
export class DesktopPreferencesController {
  private blockerId: number | null = null;
  private readonly runningAgents = new Set<string>();
  private readonly errors = new Map<string, string>();
  private readonly listeners = new Set<(state: DesktopPreferencesState) => void>();

  constructor(
    private readonly store: {
      getDesktopPreferences(): DesktopPreferences;
      setDesktopPreferences(value: DesktopPreferences): void;
    },
    private readonly native: DesktopPreferencesNativePorts,
  ) {}

  getState(): DesktopPreferencesState {
    const preferences = { ...this.store.getDesktopPreferences() };
    const capabilities = this.capabilities();
    if (capabilities.launchAtLogin) {
      try {
        const login = this.native.app!.getLoginItemSettings();
        preferences.launchAtLogin = login.openAtLogin;
        if (login.status === "requires-approval") this.errors.set("login", "Allow Praxa in System Settings → General → Login Items to launch at login.");
        else this.errors.delete("login");
      } catch (error) { this.errors.set("login", this.errorMessage(error)); }
    }
    return {
      preferences,
      capabilities,
      runtime: { sleepPrevented: this.blockerId != null && this.native.powerSaveBlocker?.isStarted(this.blockerId) === true },
      errors: [...this.errors.values()],
    };
  }

  update(raw: unknown): DesktopPreferencesState {
    const patch = parseDesktopPreferencesPatch(raw);
    const before = this.getState().preferences;
    const capabilities = this.capabilities();
    if (patch.launchAtLogin !== undefined && !capabilities.launchAtLogin) throw new Error("Launch at login is available in the installed macOS or Windows app.");
    if (patch.preventSleepWhileRunning !== undefined && !capabilities.preventSleepWhileRunning) throw new Error("Preventing sleep is unavailable in this desktop runtime.");
    const next = { ...before, ...patch };
    let loginChanged = false;
    try {
      if (patch.launchAtLogin !== undefined) {
        this.native.app!.setLoginItemSettings({ openAtLogin: next.launchAtLogin });
        loginChanged = true;
        const login = this.native.app!.getLoginItemSettings();
        if (login.openAtLogin !== next.launchAtLogin) throw new Error("The operating system could not change the login item. Check System Settings → General → Login Items.");
      }
      this.store.setDesktopPreferences(next);
      this.applySleepPreference();
    } catch (error) {
      try { this.store.setDesktopPreferences(before); } catch (rollbackError) { this.errors.set("storage", this.errorMessage(rollbackError)); }
      if (loginChanged) {
        try { this.native.app!.setLoginItemSettings({ openAtLogin: before.launchAtLogin }); } catch (rollbackError) { this.errors.set("login", this.errorMessage(rollbackError)); }
      }
      try { this.applySleepPreference(); } catch (rollbackError) { this.errors.set("sleep", this.errorMessage(rollbackError)); }
      this.emit();
      throw error;
    }
    this.errors.delete("storage");
    const state = this.getState();
    this.emit(state);
    return state;
  }

  subscribe(listener: (state: DesktopPreferencesState) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  handleAgentsEvent(event: { readonly agents: readonly ActivityAgent[] }): void {
    this.runningAgents.clear();
    for (const agent of event.agents) this.observeAgent(agent);
    this.refreshSleep();
  }

  handleAgentUpsertedEvent(event: { readonly agent: ActivityAgent }): void {
    this.observeAgent(event.agent);
    this.refreshSleep();
  }

  seedRoster(agents: readonly ActivityAgent[]): void { this.handleAgentsEvent({ agents }); }

  resetActivity(): void {
    this.runningAgents.clear();
    this.refreshSleep();
  }

  dispose(): void {
    this.runningAgents.clear();
    if (this.blockerId != null) this.native.powerSaveBlocker?.stop(this.blockerId);
    this.blockerId = null;
    this.listeners.clear();
  }

  private capabilities(): DesktopPreferencesState["capabilities"] {
    const platform = this.native.platform ?? process.platform;
    return {
      launchAtLogin: this.native.app?.isPackaged === true && (platform === "darwin" || platform === "win32"),
      preventSleepWhileRunning: this.native.powerSaveBlocker != null,
      notifications: this.native.notificationsSupported?.() === true,
    };
  }

  private observeAgent(agent: ActivityAgent): void {
    if (typeof agent?.id !== "string") return;
    if (agent.isRunning === true && agent.awaitingUserResponse == null) this.runningAgents.add(agent.id);
    else this.runningAgents.delete(agent.id);
  }

  private applySleepPreference(): void {
    const power = this.native.powerSaveBlocker;
    const shouldPrevent = this.store.getDesktopPreferences().preventSleepWhileRunning && this.runningAgents.size > 0;
    if (shouldPrevent && power != null && (this.blockerId == null || !power.isStarted(this.blockerId))) this.blockerId = power.start("prevent-app-suspension");
    else if (!shouldPrevent && this.blockerId != null) {
      power?.stop(this.blockerId);
      this.blockerId = null;
    }
    this.errors.delete("sleep");
  }

  private refreshSleep(): void {
    const wasPrevented = this.blockerId != null;
    const previousError = this.errors.get("sleep");
    try { this.applySleepPreference(); }
    catch (error) { this.errors.set("sleep", `Could not prevent sleep: ${this.errorMessage(error)}`); }
    if (wasPrevented !== (this.blockerId != null) || previousError !== this.errors.get("sleep")) this.emit();
  }

  private errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }
  private emit(state = this.getState()): void { for (const listener of this.listeners) listener(state); }
}
