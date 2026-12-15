import { useEffect, useState, useSyncExternalStore } from "react";
import type { AgentDesktopBridge } from "../../../contracts/desktop-bridge";
import { SandSelect } from "../../../ui/sand-floating-primitives";
import { SandSwitch } from "../../../ui/sand-form-primitives";
import { SandButton } from "../../../ui/sand-kit-primitives";
import { getVoicePreferencesSnapshot, initializeVoicePreferences, saveVoicePreferences, subscribeVoicePreferences, VOICE_LANGUAGE_OPTIONS, type VoicePreferences } from "./voice-preferences";

type VoiceSettingsBridge = Pick<AgentDesktopBridge, "clientPersistence">;

/** Load once at the application boundary so every composer uses saved preferences. */
export function useVoiceSettings(bridge: VoiceSettingsBridge | null | undefined) {
  useEffect(() => {
    if (bridge != null) void initializeVoicePreferences(bridge.clientPersistence).catch(() => undefined);
  }, [bridge]);
  return useSyncExternalStore(subscribeVoicePreferences, getVoicePreferencesSnapshot, getVoicePreferencesSnapshot);
}

export function VoiceSettingsPanel({ bridge }: { bridge: VoiceSettingsBridge }) {
  const { preferences, ready, pending, error } = useVoiceSettings(bridge);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [devicesPending, setDevicesPending] = useState(false);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const mediaDevices = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
  const canSelectMicrophone = mediaDevices?.enumerateDevices != null;
  const refreshDevices = async (requestPermission: boolean) => {
    if (!canSelectMicrophone || devicesPending) return;
    setDevicesPending(true);
    setDeviceError(null);
    let stream: MediaStream | undefined;
    try {
      if (requestPermission) stream = await mediaDevices.getUserMedia({ audio: true });
      setDevices((await mediaDevices.enumerateDevices()).filter((device) => device.kind === "audioinput" && device.deviceId && device.deviceId !== "default"));
    } catch (reason) {
      setDeviceError(reason instanceof Error ? reason.message : "Could not load microphones.");
    } finally {
      stream?.getTracks().forEach((track) => track.stop());
      setDevicesPending(false);
    }
  };
  useEffect(() => {
    if (!canSelectMicrophone) return;
    const refresh = () => { void refreshDevices(false); };
    refresh();
    mediaDevices.addEventListener("devicechange", refresh);
    return () => mediaDevices.removeEventListener("devicechange", refresh);
  }, [mediaDevices, canSelectMicrophone]);
  const options = [
    { value: "default", label: "System default" },
    ...devices.map((device, index) => ({ value: device.deviceId, label: device.label || `Microphone ${index + 1}` })),
    ...(preferences.microphoneId && !devices.some((device) => device.deviceId === preferences.microphoneId) ? [{ value: preferences.microphoneId, label: "Selected microphone (unavailable)" }] : []),
  ];
  const update = (patch: Partial<VoicePreferences>) => { void saveVoicePreferences(patch).catch(() => undefined); };
  return <div className="sand-settings-general sand-settings-voice">
    {error ? <div className="sand-account__error" role="alert">{error}{!ready ? <SandButton onClick={() => { void initializeVoicePreferences(bridge.clientPersistence).catch(() => undefined); }} size="sm" variant="secondary">Retry</SandButton> : null}</div> : null}
    <section><h3>General</h3>
      <div className="sand-settings-row">
        <span className="sand-settings-copy"><strong>Microphone</strong><small className="sand-settings-field__hint">Used for dictation in every chat.</small></span>
        <SandSelect ariaLabel="Microphone" className="ui-select-trigger" disabled={!ready || pending || !canSelectMicrophone} options={options} placement="bottom-end" value={preferences.microphoneId ?? "default"} onValueChange={(value) => update({ microphoneId: value === "default" ? null : value })} />
      </div>
      <div className="sand-settings-row">
        <span className="sand-settings-copy"><strong>Microphone access</strong><small className="sand-settings-field__hint">Allow microphone access to show device names and refresh available inputs.</small></span>
        <SandButton disabled={!canSelectMicrophone || devicesPending} onClick={() => { void refreshDevices(true); }} size="sm" variant="secondary">{devicesPending ? "Loading…" : "Refresh"}</SandButton>
      </div>
      {deviceError ? <p className="sand-account__error" role="alert">{deviceError}</p> : null}
      <div className="sand-settings-row">
        <span className="sand-settings-copy"><strong>Language</strong><small className="sand-settings-field__hint">Choose the language you speak, or let transcription detect it automatically.</small></span>
        <SandSelect ariaLabel="Dictation language" className="ui-select-trigger" disabled={!ready || pending} options={VOICE_LANGUAGE_OPTIONS} placement="bottom-end" value={preferences.language} onValueChange={(language) => update({ language })} />
      </div>
    </section>
    <section><h3>Dictation</h3>
      <div className="sand-settings-row">
        <SandSwitch checked={preferences.dictationSounds} disabled={!ready || pending} label={<span className="sand-settings-copy"><strong>Dictation sounds</strong><small className="sand-settings-field__hint">Play sounds when dictation starts and stops.</small></span>} onCheckedChange={(dictationSounds) => update({ dictationSounds })} />
      </div>
      <p className="sand-settings-field__hint">Use the microphone in a chat to dictate into its composer. Dictation uses your signed-in Praxa account. Press Escape to cancel a recording.</p>
    </section>
  </div>;
}
