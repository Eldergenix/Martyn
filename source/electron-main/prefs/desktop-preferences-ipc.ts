import { DESKTOP_PREFERENCES_CHANNELS } from "../../shared/desktop-preferences.js";
import { normalizePersonalizationSettings } from "../../shared/personalization.js";
import type { ProductionIpcRegistrar } from "../adapters/ipc.js";

/** These settings can only be accessed by the trusted app window's main frame. */
export const registerDesktopPreferencesIpc: ProductionIpcRegistrar = (context, ipc) => {
  const assertTrusted = (event: { readonly sender: unknown; readonly senderFrame: unknown }): void => {
    const contents = context.getTrustedContents();
    const frame = contents == null ? null : Reflect.get(contents, "mainFrame");
    if (contents == null || frame == null || event.sender !== contents || event.senderFrame !== frame) throw new Error("Desktop preferences are only accessible from the app window.");
  };
  const controller = context.settings.desktopPreferences;
  ipc.handle(DESKTOP_PREFERENCES_CHANNELS.get, (event) => {
    assertTrusted(event);
    if (controller == null) throw new Error("Desktop preferences are unavailable in this runtime.");
    return controller.getState();
  });
  ipc.handle(DESKTOP_PREFERENCES_CHANNELS.update, (event, patch: unknown) => {
    assertTrusted(event);
    if (controller == null) throw new Error("Desktop preferences are unavailable in this runtime.");
    return controller.update(patch);
  });
  ipc.handle("praxa:personalization:get", (event) => {
    assertTrusted(event);
    return context.settings.settingsStore.getPersonalization();
  });
  ipc.handle("praxa:personalization:set", async (event, value: unknown) => {
    assertTrusted(event);
    if (typeof value !== "object" || value == null || Array.isArray(value)) throw new TypeError("Personalization must be an object.");
    const preferences = normalizePersonalizationSettings(value);
    context.settings.settingsStore.setPersonalization(preferences);
    try {
      const saved = await context.coordinatorResync.pushHostSettings({ personalization: preferences });
      if (saved == null) throw new Error("The computer is disconnected.");
    } catch (error) {
      throw new Error(`Personalization was saved locally and will sync when your computer reconnects. ${error instanceof Error ? error.message : String(error)}`);
    }
    return context.settings.settingsStore.getPersonalization();
  });
  const unsubscribe = controller?.subscribe((state) => {
    const contents = context.getTrustedContents();
    if (contents != null && !contents.isDestroyed()) contents.send(DESKTOP_PREFERENCES_CHANNELS.changed, state);
  });
  return { dispose: () => unsubscribe?.() };
};
