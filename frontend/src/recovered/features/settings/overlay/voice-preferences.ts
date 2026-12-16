
export const VOICE_PREFERENCES_KEY = "sand.voice-preferences.v1";
export const VOICE_LANGUAGE_OPTIONS = [
  { value: "auto", label: "Automatic" },
  { value: "ar", label: "Arabic" },
  { value: "zh", label: "Chinese" },
  { value: "cs", label: "Czech" },
  { value: "da", label: "Danish" },
  { value: "nl", label: "Dutch" },
  { value: "en", label: "English" },
  { value: "fi", label: "Finnish" },
  { value: "fr", label: "French" },
  { value: "de", label: "German" },
  { value: "el", label: "Greek" },
  { value: "he", label: "Hebrew" },
  { value: "hi", label: "Hindi" },
  { value: "hu", label: "Hungarian" },
  { value: "id", label: "Indonesian" },
  { value: "it", label: "Italian" },
  { value: "ja", label: "Japanese" },
  { value: "ko", label: "Korean" },
  { value: "ms", label: "Malay" },
  { value: "no", label: "Norwegian" },
  { value: "pl", label: "Polish" },
  { value: "pt", label: "Portuguese" },
  { value: "ro", label: "Romanian" },
  { value: "ru", label: "Russian" },
  { value: "es", label: "Spanish" },
  { value: "sv", label: "Swedish" },
  { value: "th", label: "Thai" },
  { value: "tr", label: "Turkish" },
  { value: "uk", label: "Ukrainian" },
  { value: "vi", label: "Vietnamese" },
] as const;

export type VoiceLanguage = (typeof VOICE_LANGUAGE_OPTIONS)[number]["value"];
export interface VoicePreferences {
  language: VoiceLanguage;
  microphoneId: string | null;
  dictationSounds: boolean;
}
export const DEFAULT_VOICE_PREFERENCES: Readonly<VoicePreferences> = Object.freeze({ language: "auto", microphoneId: null, dictationSounds: true });
// The read/write subset of the desktop bridge's clientPersistence, declared here so this
// module does not depend on the full bridge contract.
type VoicePersistence = {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
};
interface VoicePreferencesSnapshot {
  preferences: Readonly<VoicePreferences>;
  ready: boolean;
  pending: boolean;
  error: string | null;
}

export function parseVoicePreferences(raw: string | null): VoicePreferences {
  if (raw == null) return { ...DEFAULT_VOICE_PREFERENCES };
  try {
    const value: unknown = JSON.parse(raw);
    if (value == null || typeof value !== "object" || Array.isArray(value)) return { ...DEFAULT_VOICE_PREFERENCES };
    const record = value as Record<string, unknown>;
    if (record.schemaVersion !== 1) return { ...DEFAULT_VOICE_PREFERENCES };
    return {
      language: VOICE_LANGUAGE_OPTIONS.some((option) => option.value === record.language) ? record.language as VoiceLanguage : "auto",
      microphoneId: typeof record.microphoneId === "string" && record.microphoneId.length > 0 ? record.microphoneId : null,
      dictationSounds: typeof record.dictationSounds === "boolean" ? record.dictationSounds : DEFAULT_VOICE_PREFERENCES.dictationSounds,
    };
  } catch { return { ...DEFAULT_VOICE_PREFERENCES }; }
}

let persistence: VoicePersistence | undefined;
let loading: Promise<void> | undefined;
let snapshot: VoicePreferencesSnapshot = { preferences: DEFAULT_VOICE_PREFERENCES, ready: false, pending: false, error: null };
const listeners = new Set<() => void>();
function publish(next: VoicePreferencesSnapshot) { snapshot = next; for (const listener of listeners) listener(); }
export function subscribeVoicePreferences(listener: () => void): () => void { listeners.add(listener); return () => listeners.delete(listener); }
export function getVoicePreferencesSnapshot(): VoicePreferencesSnapshot { return snapshot; }
export function getVoicePreferences(): Readonly<VoicePreferences> { return snapshot.preferences; }

export function initializeVoicePreferences(nextPersistence: VoicePersistence): Promise<void> {
  if (persistence === nextPersistence && (loading || snapshot.ready)) return loading ?? Promise.resolve();
  persistence = nextPersistence;
  publish({ preferences: DEFAULT_VOICE_PREFERENCES, ready: false, pending: false, error: null });
  const request = nextPersistence.read(VOICE_PREFERENCES_KEY).then((raw) => {
    if (persistence === nextPersistence) publish({ preferences: parseVoicePreferences(raw), ready: true, pending: false, error: null });
  }, (reason: unknown) => {
    const error = reason instanceof Error ? reason.message : String(reason);
    if (persistence === nextPersistence) publish({ ...snapshot, ready: false, error: `Could not load voice settings: ${error}` });
    throw reason;
  }).finally(() => { if (loading === request) loading = undefined; });
  loading = request;
  return request;
}

export async function waitForVoicePreferences(): Promise<void> { await loading; }

export async function saveVoicePreferences(patch: Partial<VoicePreferences>): Promise<void> {
  const target = persistence;
  if (target == null || !snapshot.ready) throw new Error("Voice settings have not loaded yet.");
  if (snapshot.pending) return;
  const preferences = { ...snapshot.preferences, ...patch };
  publish({ ...snapshot, pending: true, error: null });
  try {
    await target.write(VOICE_PREFERENCES_KEY, JSON.stringify({ schemaVersion: 1, ...preferences }));
    if (persistence === target) publish({ preferences, ready: true, pending: false, error: null });
  } catch (reason) {
    const error = reason instanceof Error ? reason.message : String(reason);
    if (persistence === target) publish({ ...snapshot, pending: false, error: `Could not save voice settings: ${error}` });
    throw reason;
  }
}
