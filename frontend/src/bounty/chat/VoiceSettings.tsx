import { useEffect, useState, useSyncExternalStore } from "react";
import type { NullwrightBridge } from "../../../../source/shared/nullwright";
import { RefreshCw } from "lucide-react";
import { Button } from "../ui/Button";
import {
  getVoicePreferencesSnapshot, initializeVoicePreferences, saveVoicePreferences,
  subscribeVoicePreferences, VOICE_LANGUAGE_OPTIONS, type VoicePreferences,
} from "../../recovered/features/settings/overlay/voice-preferences";

const persistence = {
  async read(key: string) { return localStorage.getItem(key); },
  async write(key: string, value: string) { localStorage.setItem(key, value); },
};

export function initializeVoice() {
  // The recovered store publishes load/save errors to the settings panel.
  void initializeVoicePreferences(persistence).catch(() => undefined);
}

export function VoiceSettings({ bridge }: { bridge: NullwrightBridge }) {
  const { preferences, ready, pending, error } = useSyncExternalStore(subscribeVoicePreferences, getVoicePreferencesSnapshot);
  const [languages, setLanguages] = useState<string[]>([]);
  const [languageError, setLanguageError] = useState(false);
  useEffect(() => {
    void bridge.dictationLanguages().then(setLanguages, () => setLanguageError(true));
  }, [bridge]);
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
  return <>
    <h1>Voice</h1>
    <p>Dictation runs on this Mac. Only the text goes to your model when you send a message.</p>
    {error && <div className="inlineAlert"><p role="alert">{error}</p>{!ready && <Button size="small" icon={RefreshCw} onClick={initializeVoice}>Retry</Button>}</div>}
    <div className="group voiceSettings">
      <label className="row">
        <div className="grow"><strong>Microphone</strong><p>Used for dictation in every chat.</p></div>
        <select aria-label="Microphone" value={preferences.microphoneId ?? "default"} disabled={!ready || pending || !canSelectMicrophone}
          onChange={e => update({ microphoneId: e.target.value === "default" ? null : e.target.value })}>
          {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      <div className="row">
        <div className="grow"><strong>Microphone access</strong><p>Allow access to show device names and refresh available inputs.</p></div>
        <button className="secondary" disabled={!canSelectMicrophone || devicesPending} onClick={() => void refreshDevices(true)}>
          {devicesPending ? "Loading…" : "Refresh"}
        </button>
      </div>
      {deviceError && <p role="alert">{deviceError}</p>}
      <label className="row">
        <div className="grow"><strong>Language</strong><p>macOS may download a speech model the first time you use a language.</p></div>
        <select aria-label="Dictation language" value={preferences.language} disabled={!ready || pending}
          onChange={e => {
            const language = VOICE_LANGUAGE_OPTIONS.find(option => option.value === e.target.value);
            if (language) update({ language: language.value });
          }}>
          <option value="auto">System language</option>
          {VOICE_LANGUAGE_OPTIONS.filter(option => languages.includes(option.value) ||
            (option.value !== "auto" && preferences.language === option.value)).map(option =>
            <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      {languageError && <p role="alert">Could not load languages from macOS.</p>}
    </div>
    <div className="group">
      <label className="row">
        <div className="grow"><strong>Dictation sounds</strong><p>Play sounds when dictation starts and stops.</p></div>
        <input type="checkbox" checked={preferences.dictationSounds} disabled={!ready || pending}
          onChange={e => update({ dictationSounds: e.target.checked })}/>
      </label>
      <header><p>Click the waveform to start, or use the microphone to dictate into a draft. Stop to edit, press Enter to send, or press Escape to cancel.</p></header>
    </div>
  </>;
}
