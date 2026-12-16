import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ArrowUp, AudioLines, Maximize2, Mic, Minimize2, Plus, Square } from "lucide-react";
import type { NullwrightBridge } from "../../../../source/shared/nullwright";
import { VoiceWaveform } from "../../recovered/features/conversation/workspace/voice";
import { SandSpinner } from "../../recovered/ui/sand-status-primitives";
import { useDictation } from "./useDictation";
import "./dictation.css";

import "./composer.css";
import { useI18n } from "../i18n";

type Props = {
  bridge: NullwrightBridge;
  input: RefObject<HTMLTextAreaElement | null>;
  onChange: (text: string) => void;
  prompt: string;
  modelId?: string;
  children: ReactNode;
  selection: ReactNode;
  controls: ReactNode;
  menuOpen: boolean;
  onAdd: () => void;
  onSend: () => void;
  onStop?: () => void;
  canSend: boolean;
};

// Measure the inline draft independently of the textarea. Once controls move
// below the editor its new width must not cause it to switch back and forth.
export function Composer(props: Props) {
  const { bridge, prompt, children, selection, controls, menuOpen, onAdd, onStop, canSend, input } = props;
  const { voice, busy, pending, composing, setComposing, submit } = useDictation(props);
  const { t } = useI18n();
  const [wrapped, setWrapped] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const width = useRef<HTMLSpanElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const multiline = !!selection || wrapped || prompt.includes("\n") || busy;
  const recording = voice.isRecording;
  const send = !!prompt.trim() || recording || !bridge.dictationAvailable;
  const label = recording ? t("composer.finishAndSend") : send ? t("composer.send") : t("composer.startVoice");
  function dictate() {
    input.current?.focus({ preventScroll: true });
    voice.handleMicClick();
  }

  useLayoutEffect(() => {
    const shell = form.current!, measure = width.current!, actions = tools.current!;
    const resize = () => {
      const space = shell.clientWidth - actions.offsetWidth - 68;
      setWrapped(space < Math.max(120, measure.offsetWidth));
    };
    const observer = new ResizeObserver(resize);
    for (const element of [shell, actions, measure]) observer.observe(element);
    resize();
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => { if (!prompt) setExpanded(false); }, [prompt]);

  return <form ref={form} className="gptComposer" data-slot="chat-input"
    data-layout={multiline || expanded ? "stacked" : "inline"} data-expanded={expanded}
    data-voice-busy={busy || undefined} onCompositionStartCapture={() => setComposing(true)}
    onCompositionEnd={() => setComposing(false)} onSubmit={e => { e.preventDefault(); submit(); }}>
    <div className="gptMeasure" aria-hidden="true"><span ref={width}>{prompt.slice(0, 1000)}</span></div>
    {selection}
    <button aria-label={t("composer.addContext")} title={t("composer.addContext")} aria-haspopup="menu" aria-controls={menuOpen ? "composer-actions" : undefined} aria-expanded={menuOpen}
      className="gptRound gptAdd nwTrigger" type="button" onMouseDown={e => e.preventDefault()}
      onClick={onAdd} disabled={busy}><Plus/></button>
    <div className="gptEditor">
      {children}
      {(multiline && prompt || expanded) && <button type="button" className="gptExpand icon"
        aria-label={expanded ? t("composer.collapse") : t("composer.expand")} onClick={() => {
          setExpanded(!expanded); input.current?.focus({ preventScroll: true });
        }}>{expanded ? <Minimize2/> : <Maximize2/>}</button>}
    </div>
    <div className="gptActions" ref={tools}>
      {controls}
      {recording ? <button aria-label={t("composer.stopDictation")} className="sand-recording-chip" onClick={voice.handleStopClick} type="button">
        <span aria-hidden="true" className="sand-recording-chip__stop"/>
        <span className="sand-recording-chip__timer">{voice.recordingDuration}</span>
        <span className="sand-recording-chip__waveform"><VoiceWaveform stream={voice.stream}/></span>
      </button> : busy ? <span className="sand-prompt-voice-processing" role="status">
        <SandSpinner ariaLabel={t("composer.dictation")} size={18}/>{voice.isActivating ? t("composer.listening") : t("composer.transcribing")}
      </span> : bridge.dictationAvailable && send && !onStop &&
        <button className="gptRound gptMic" type="button" aria-label={t("composer.dictate")} title={t("composer.dictate")} onClick={dictate}><Mic/></button>}
      {onStop ? <button aria-label={t("composer.stopResponse")} title={t("composer.stopResponse")} type="button" onClick={onStop}
        className="gptRound gptPrimary"><Square fill="currentColor" size={14}/></button> :
        (!busy || recording) && <button aria-label={label} title={label}
          type={send ? "submit" : "button"} disabled={composing || (recording ? !!pending : send && !canSend)}
          className="gptRound gptPrimary" onClick={send ? undefined : dictate}>
          {send ? <ArrowUp/> : <AudioLines/>}
        </button>}
    </div>
    {voice.error && <p className="sand-prompt-voice-error" role="status">{voice.error.message}</p>}
  </form>;
}
