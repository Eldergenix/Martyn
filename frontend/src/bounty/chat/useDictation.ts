import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { NullwrightBridge } from "../../../../source/shared/nullwright";
import { useVoiceSession, type VoiceTranscriber } from "../../recovered/features/conversation/workspace/voice";

// MediaRecorder chooses the container. Chromium decodes it locally and resamples
// to SpeechTranscriber's mono 16 kHz format before crossing into main.
function recordingSource(bridge: NullwrightBridge) {
  let generation = 0;
  let transcribing = false;
  const transcribe: VoiceTranscriber = async (audio, _mimeType, language) => {
    const request = ++generation;
    const decoded = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(audio.slice().buffer);
    if (generation !== request) return { text: "" };
    const samples = new Int16Array(decoded.length);
    const mono = decoded.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = Math.round(Math.max(-1, Math.min(1, mono[i]!)) * 32767);
    }
    transcribing = true;
    try {
      return await bridge.transcribeAudio(samples, language);
    } catch (error) {
      throw new Error(error instanceof Error ? error.message.replace(/^.*?Error: /, "") : "Could not transcribe audio.");
    } finally {
      if (request === generation) transcribing = false;
    }
  };
  function cancel() {
    generation++;
    if (transcribing) void bridge.cancelDictation();
    transcribing = false;
  }
  return { transcribe, cancel };
}

type DictationProps = {
  bridge: NullwrightBridge;
  input: RefObject<HTMLTextAreaElement | null>;
  prompt: string;
  canSend: boolean;
  onChange: (text: string) => void;
  onSend: () => void;
};

// Keep the recovered finish -> final -> inserted sequence. Nullwright's editor
// is a controlled textarea, so a send must wait for the draft owner to commit.
type Pending =
  | { phase: "finishing" }
  | { phase: "final"; text: string; send: boolean }
  | { phase: "inserted"; prompt: string; caret: number; send: boolean };

export function useDictation({ bridge, input, prompt, canSend, onChange, onSend }: DictationProps) {
  const source = useMemo(() => recordingSource(bridge), [bridge]);
  const voice = useVoiceSession(source);
  const [pending, setPending] = useState<Pending | null>(null);
  const [composing, setComposing] = useState(false);
  const finishIntent = useRef(false);
  const handled = useRef<Pending | null>(null);
  const busy = voice.isRecording || voice.isActivating || voice.isProcessing || pending !== null;

  useEffect(() => {
    const unsubscribe = voice.controller.onFinal(text => {
      setPending({ phase: "final", text, send: finishIntent.current });
      finishIntent.current = false;
    });
    return () => {
      unsubscribe();
      source.cancel();
      finishIntent.current = false;
    };
  }, [voice.controller, source]);

  useEffect(() => {
    if (!pending || handled.current === pending) return;
    const status = voice.controller.getState().status;
    if (pending.phase === "finishing") {
      // A short, empty or failed recording never authorizes sending a draft.
      if (status === "idle" || status === "error") {
        finishIntent.current = false;
        setPending(null);
      }
      return;
    }
    if (composing) return;
    const field = input.current;
    if (!field) return;
    handled.current = pending;
    if (pending.phase === "final") {
      const before = field.value.slice(0, field.selectionStart);
      const text = (before && !/\s$/.test(before) ? " " : "") + pending.text;
      const next = before + text + field.value.slice(field.selectionEnd);
      if (next === field.value) { setPending(null); return; }
      onChange(next);
      setPending({ phase: "inserted", prompt: next, caret: before.length + text.length, send: pending.send });
      return;
    }
    setPending(null);
    if (prompt !== pending.prompt) return;
    field.focus();
    field.setSelectionRange(pending.caret, pending.caret);
    if (pending.send && canSend && status === "idle") onSend();
  }, [pending, voice.controller, voice.isRecording, voice.isProcessing, composing, input, prompt, canSend, onChange, onSend]);

  useEffect(() => {
    if (!busy) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || (event.target as Element)?.closest?.(".mpMenu")) return;
      event.preventDefault();
      finishIntent.current = false;
      setPending(null);
      source.cancel();
      voice.handleCancelClick();
      input.current?.focus();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [busy, input, source, voice.handleCancelClick]);

  function submit() {
    if (composing) return;
    if (!busy) { onSend(); return; }
    if (voice.isRecording && !finishIntent.current && !pending) {
      finishIntent.current = true;
      setPending({ phase: "finishing" });
      voice.handleStopClick();
    }
  }
  return { voice, busy, pending, composing, setComposing, submit };
}
