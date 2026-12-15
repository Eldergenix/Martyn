import { Fragment, memo, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import { useCodeThemeId } from "../../settings/overlay/code-theme-state";
import { MermaidDiagram } from "./mermaid";
import { canHighlightMessageCode, messageCodeHighlightForContent, messageCodeLanguage, MESSAGE_CODE_HIGHLIGHT_INTERVAL_MS, type MessageCodeHighlight } from "./message-code-model";
import "./message-code-block.css";

function useCodeVisibility(ref: RefObject<HTMLDivElement | null>): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || ref.current == null) { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      setVisible(true); observer.disconnect();
    }, { rootMargin: "600px 0px" });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref]);
  return visible;
}

interface HighlightWork {
  disposed: boolean;
  pending: boolean;
  lastStarted: number;
  timer: ReturnType<typeof setTimeout> | null;
  latest: { code: string; language: string; enabled: boolean; theme: string };
}
function newHighlightWork(): HighlightWork { return { disposed: false, pending: false, lastStarted: 0, timer: null, latest: { code: "", language: "", enabled: false, theme: "default" } }; }

function useMessageCodeHighlight(code: string, language: string, enabled: boolean): MessageCodeHighlight | null {
  const theme = useCodeThemeId();
  const [highlight, setHighlight] = useState<MessageCodeHighlight | null>(null);
  const work = useRef(newHighlightWork());
  const schedule = (state: HighlightWork) => {
    if (state.disposed || state.pending || state.timer != null || !state.latest.enabled) return;
    const delay = Math.max(0, MESSAGE_CODE_HIGHLIGHT_INTERVAL_MS - (Date.now() - state.lastStarted));
    if (delay > 0) { state.timer = setTimeout(() => { state.timer = null; schedule(state); }, delay); return; }
    const request = state.latest;
    state.pending = true; state.lastStarted = Date.now();
    void import("./message-code-highlighter").then(module => module.highlightMessageCode(request.code, request.language, request.theme)).then(result => {
      if (!state.disposed && result != null && result.theme === state.latest.theme && result.language === state.latest.language && state.latest.code.startsWith(result.code)) setHighlight(result);
    }).catch(() => {}).finally(() => {
      if (state.disposed) return;
      state.pending = false;
      if (state.latest.code !== request.code || state.latest.language !== request.language || state.latest.theme !== request.theme) schedule(state);
    });
  };
  useEffect(() => {
    const state = newHighlightWork();
    work.current = state;
    return () => { state.disposed = true; if (state.timer != null) clearTimeout(state.timer); };
  }, []);
  useEffect(() => {
    const state = work.current;
    state.latest = { code, language, enabled, theme };
    if (!enabled && state.timer != null) { clearTimeout(state.timer); state.timer = null; }
    schedule(state);
  }, [code, language, enabled, theme]);
  return highlight;
}

/** Highlighted prefixes and unprocessed suffixes always reproduce code bytes. */
export const MessageCodeText = memo(function MessageCodeText({ code, language, highlight, themeId }: { code: string; language: string; highlight: MessageCodeHighlight | null; themeId?: string }) {
  const selectedTheme = useCodeThemeId();
  const resolved = messageCodeLanguage(language);
  const current = messageCodeHighlightForContent(code, resolved, highlight, themeId ?? selectedTheme);
  return <code className={resolved.className} data-highlighted={current != null || undefined}>{current == null ? code : <>
    {current.tokens.map(token => {
      const style: CSSProperties = { color: token.color,
        fontStyle: token.fontStyle != null && (token.fontStyle & 1) !== 0 ? "italic" : undefined,
        fontWeight: token.fontStyle != null && (token.fontStyle & 2) !== 0 ? 700 : undefined,
        textDecoration: token.fontStyle != null && (token.fontStyle & 4) !== 0 ? "underline" : undefined };
      return token.color == null && token.fontStyle == null ? <Fragment key={token.offset}>{token.text}</Fragment> : <span key={token.offset} style={style}>{token.text}</span>;
    })}{code.slice(current.code.length)}
  </>}</code>;
});

function MessageCodeCopyButton({ code, isStreaming }: { code: string; isStreaming: boolean }) {
  const [result, setResult] = useState<{ code: string; status: "pending" | "copied" | "failed" } | null>(null);
  const alive = useRef(false), pending = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (result == null || result.status === "pending") return;
    const timer = setTimeout(() => setResult(null), 2_000);
    return () => clearTimeout(timer);
  }, [result]);
  const status = result?.status === "pending" ? "pending" : result?.code === code ? result.status : "idle";
  const label = status === "pending" ? "Copying code…" : status === "copied" ? "Copied" : status === "failed" ? "Could not copy code. Try again." : isStreaming ? "Copy code so far" : "Copy code";
  return <><button aria-label={label} aria-busy={status === "pending" || undefined} className="sand-message-code-action sand-code-copy" data-copy-status={status} disabled={code.length === 0 || result?.status === "pending"} title={label} type="button" onClick={event => {
    event.stopPropagation();
    if (pending.current) return;
    pending.current = true; setResult({ code, status: "pending" });
    void Promise.resolve().then(() => {
      if (typeof navigator === "undefined" || navigator.clipboard == null) throw new Error("Clipboard unavailable");
      return navigator.clipboard.writeText(code);
    }).then(() => { if (alive.current) setResult({ code, status: "copied" }); }, () => { if (alive.current) setResult({ code, status: "failed" }); })
      .finally(() => { pending.current = false; });
  }}><CodexIcon name={status === "copied" ? "check-compact" : "copy-compact"} size={16} /></button>
    <span aria-live="polite" className="sand-message-code-status" role="status">{status === "copied" ? "Code copied" : status === "failed" ? "Could not copy code. Try again." : ""}</span></>;
}

export interface MessageCodeBlockProps { readonly code: string; readonly language: string; readonly complete: boolean; readonly isStreaming: boolean }

/** The same leaf owns user, assistant, imported and nested code actions. */
export const MessageCodeBlock = memo(function MessageCodeBlock({ code, language, complete, isStreaming }: MessageCodeBlockProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const visible = useCodeVisibility(ref);
  const resolved = useMemo(() => messageCodeLanguage(language), [language]);
  const diagram = resolved.id === "mermaid" && complete;
  const [wrapped, setWrapped] = useState(false);
  const highlight = useMessageCodeHighlight(code, resolved.id ?? "", visible && !diagram && canHighlightMessageCode(code, resolved));
  const fallback = <div className="sand-message-code-block sand-code-figure" data-markdown-copy="code-block" data-streaming={isStreaming || undefined} ref={ref}>
    <div className="sand-message-code-header sand-code-header" data-markdown-copy="exclude"><CodexIcon className="sand-message-code-language-icon" name="code" size={16} />
      <span className="sand-message-code-language" title={resolved.label}>{resolved.label}</span><div aria-label="Code actions" className="sand-message-code-actions" role="group">
        <button aria-label={wrapped ? "Disable word wrap" : "Enable word wrap"} aria-pressed={wrapped} className="sand-message-code-action sand-code-wrap" onClick={() => setWrapped(value => !value)} title={wrapped ? "Disable word wrap" : "Enable word wrap"} type="button"><CodexIcon name={wrapped ? "text-wrap" : "text-overflow"} size={16} /></button>
        <MessageCodeCopyButton code={code} isStreaming={isStreaming} />
      </div>
    </div>
    <div aria-label={`${resolved.label} block`} className="sand-message-code-scroll sand-code-scroll" dir="ltr" role="region" tabIndex={0}>
      <pre className="sand-message-code-pre sand-code-block" data-wrap={wrapped || undefined}><MessageCodeText code={code} language={language} highlight={highlight} /></pre>
    </div>
  </div>;
  return diagram ? <MermaidDiagram code={code} fallback={fallback} /> : fallback;
});
