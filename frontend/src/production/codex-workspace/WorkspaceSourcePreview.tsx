import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MessageCodeText } from "../../recovered/features/conversation/workspace/message-code-block";
import { canHighlightMessageCode, type MessageCodeHighlight } from "../../recovered/features/conversation/workspace/message-code-model";
import { useCodeThemeId } from "../../recovered/features/settings/overlay/code-theme-state";
import { workspaceSourceLanguage, workspaceSourceLineNumber, workspaceSourceLines, type WorkspaceSourceLine, type WorkspaceSourceMetadata } from "./workspace-source-preview-model";

export interface WorkspaceSourcePreviewProps {
  readonly text: string;
  readonly file: WorkspaceSourceMetadata;
  readonly wrapped?: boolean;
}

interface SourceLineBounds { readonly top: number; readonly height: number }
interface SourceGeometry { readonly lines: readonly WorkspaceSourceLine[]; readonly wrapped: boolean; readonly rows: readonly SourceLineBounds[]; readonly height: number }
interface SourceSelection { readonly lines: readonly WorkspaceSourceLine[]; readonly anchor: number; readonly end: number }
interface SourceNavigation { readonly lines: readonly WorkspaceSourceLine[]; readonly value: string; readonly before: SourceSelection | null; readonly scrollTop: number; readonly invalid: boolean }

/** Native source navigation close glyph (review-file-source-breadcrumb it). */
function SourceNavigationCloseIcon() {
  return <svg aria-hidden="true" focusable="false" width={12} height={12} viewBox="0 0 16 16"><path fill="currentColor" d="M3.21967 3.21967C3.51256 2.92678 3.98744 2.92678 4.28033 3.21967L8 6.93934L11.7197 3.21967C12.0126 2.92678 12.4874 2.92678 12.7803 3.21967C13.0732 3.51256 13.0732 3.98744 12.7803 4.28033L9.06066 8L12.7803 11.7197C13.0732 12.0126 13.0732 12.4874 12.7803 12.7803C12.4874 13.0732 12.0126 13.0732 11.7197 12.7803L8 9.06066L4.28033 12.7803C3.98744 13.0732 3.51256 13.0732 3.21967 12.7803C2.92678 12.4874 2.92678 12.0126 3.21967 11.7197L6.93934 8L3.21967 4.28033C2.92678 3.98744 2.92678 3.51256 3.21967 3.21967Z" /></svg>;
}

/** Measure original DOM text rather than rebuilding lines or normalizing their endings. */
function measureSourceLines(pre: HTMLPreElement, text: string, lines: readonly WorkspaceSourceLine[], wrapped: boolean): SourceGeometry | null {
  const code = pre.querySelector("code");
  if (code == null || code.textContent !== text) return null;
  const style = getComputedStyle(pre);
  const lineHeight = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 12) * 1.8;
  if (!wrapped || text.length === 0) return { lines, wrapped, rows: lines.map((_, index) => ({ top: index * lineHeight, height: lineHeight })), height: lines.length * lineHeight };
  const nodes: { node: Text; start: number; end: number }[] = [];
  const walker = pre.ownerDocument.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  let offset = 0;
  for (let node = walker.nextNode(); node != null; node = walker.nextNode()) {
    nodes.push({ node: node as Text, start: offset, end: offset + (node.textContent?.length ?? 0) });
    offset = nodes[nodes.length - 1]!.end;
  }
  if (nodes.length === 0 || offset !== text.length) return null;
  const point = (at: number) => {
    let low = 0, high = nodes.length - 1;
    while (low < high) { const middle = (low + high) >>> 1; if (nodes[middle]!.end <= at) low = middle + 1; else high = middle; }
    const node = nodes[low]!;
    return { node: node.node, offset: Math.min(node.end - node.start, at - node.start) };
  };
  const rects = (start: number, end: number) => {
    const range = pre.ownerDocument.createRange(), from = point(start), to = point(end);
    range.setStart(from.node, from.offset); range.setEnd(to.node, to.offset);
    return Array.from(range.getClientRects()).filter(rect => rect.height > 0);
  };
  const firstTop = rects(0, 1)[0]?.top ?? pre.getBoundingClientRect().top;
  const tops = lines.map((line, index) => {
    if (line.start < text.length) return Math.max(0, (rects(line.start, line.start + 1)[0]?.top ?? firstTop + index * lineHeight) - firstTop);
    const previous = lines[index - 1];
    const last = previous == null ? null : rects(previous.start, Math.max(previous.start + 1, previous.end)).at(-1);
    return last == null ? index * lineHeight : last.top - firstTop + lineHeight;
  });
  const lastLine = lines.at(-1)!;
  const lastRect = lastLine.end > lastLine.start ? rects(lastLine.start, lastLine.end).at(-1) : null;
  const height = Math.max(tops.at(-1)! + lineHeight, lastRect == null ? 0 : lastRect.top - firstTop + lineHeight);
  return { lines, wrapped, height, rows: tops.map((top, index) => ({ top, height: Math.max(lineHeight, (tops[index + 1] ?? height) - top) })) };
}

/** Read-only source: original text remains selectable while local grammar assets load. */
export const WorkspaceSourcePreview = memo(function WorkspaceSourcePreview({ text, file, wrapped = false }: WorkspaceSourcePreviewProps) {
  const theme = useCodeThemeId();
  const host = useRef<HTMLDivElement>(null);
  const source = useRef<HTMLPreElement>(null), gutter = useRef<HTMLDivElement>(null), lineInput = useRef<HTMLInputElement>(null);
  const drag = useRef<{ lines: readonly WorkspaceSourceLine[]; anchor: number; pointerId: number } | null>(null);
  const navigationOwner = useRef<SourceNavigation | null>(null);
  const navigationBlurFrame = useRef<number | null>(null);
  const [visible, setVisible] = useState(false);
  const [highlight, setHighlight] = useState<MessageCodeHighlight | null>(null);
  const [geometry, setGeometry] = useState<SourceGeometry | null>(null);
  const [selection, setSelection] = useState<SourceSelection | null>(null);
  const [navigation, setNavigation] = useState<SourceNavigation | null>(null);
  const [focusedLine, setFocusedLine] = useState<{ lines: readonly WorkspaceSourceLine[]; number: number } | null>(null);
  const hintId = useId(), inputId = useId();
  const language = useMemo(() => workspaceSourceLanguage(file), [file.name, file.mimeType]);
  const indexedLines = useMemo(() => workspaceSourceLines(text), [text]);
  const lines = visible ? indexedLines : null;
  const eligible = canHighlightMessageCode(text, language);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || host.current == null) { setVisible(true); return; }
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (!active || !entries.some(entry => entry.isIntersecting)) return;
      setVisible(true); observer.disconnect();
    }, { rootMargin: "80px" });
    observer.observe(host.current);
    return () => { active = false; observer.disconnect(); };
  }, []);
  useEffect(() => {
    if (!visible || !eligible || language.id == null) return;
    let active = true;
    const languageId = language.id;
    void import("../../recovered/features/conversation/workspace/message-code-highlighter")
      .then(module => active ? module.highlightMessageCode(text, languageId, theme) : null)
      .then(result => { if (active && result?.code === text && result.language === languageId) setHighlight(result); })
      .catch(() => { /* The exact plain source remains readable if local assets fail. */ });
    return () => { active = false; };
  }, [text, language.id, eligible, visible, theme]);
  // A file replacement never reuses the previous file's streaming-prefix tokens.
  const current = eligible && highlight?.code === text && highlight.language === language.id && (highlight.theme ?? "default") === theme ? highlight : null;
  useLayoutEffect(() => {
    if (lines == null || source.current == null) return;
    const pre = source.current;
    let active = true, frame: number | null = null;
    const measure = () => {
      if (!active) return;
      const next = measureSourceLines(pre, text, lines, wrapped);
      if (next != null) setGeometry(previous => previous?.lines === lines && previous.wrapped === wrapped && previous.height === next.height && previous.rows.every((row, index) => row.top === next.rows[index]?.top && row.height === next.rows[index]?.height) ? previous : next);
    };
    const schedule = () => { if (active && frame == null) frame = requestAnimationFrame(() => { frame = null; measure(); }); };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(pre); window.addEventListener("resize", schedule);
    void pre.ownerDocument.fonts?.ready.then(schedule); pre.ownerDocument.fonts?.addEventListener("loadingdone", schedule);
    return () => { active = false; observer?.disconnect(); window.removeEventListener("resize", schedule); pre.ownerDocument.fonts?.removeEventListener("loadingdone", schedule); if (frame != null) cancelAnimationFrame(frame); };
  }, [text, lines, wrapped, current]);
  const bounds = geometry?.lines === lines && geometry.wrapped === wrapped ? geometry : null;
  const selected = lines != null && selection?.lines === lines ? selection : null;
  const navigating = lines != null && navigation?.lines === lines ? navigation : null;
  const firstSelected = selected == null ? 0 : Math.min(selected.anchor, selected.end);
  const lastSelected = selected == null ? 0 : Math.max(selected.anchor, selected.end);
  const tabLine = focusedLine?.lines === lines ? focusedLine.number : 1;
  const rows = bounds?.rows ?? lines?.map((_, index) => ({ top: index * 21.6, height: 21.6 })) ?? [];
  const selectLine = (number: number, extend = false, focus = false) => {
    if (lines == null) return;
    source.current?.ownerDocument.getSelection()?.removeAllRanges();
    setSelection({ lines, anchor: extend && selected != null ? selected.anchor : number, end: number });
    setFocusedLine({ lines, number });
    if (focus) gutter.current?.querySelector<HTMLButtonElement>(`[data-line="${number}"]`)?.focus({ preventScroll: true });
  };
  const scrollToLine = (number: number) => {
    const row = rows[number - 1];
    if (host.current == null || source.current == null || row == null) return;
    const sourceTop = source.current.getBoundingClientRect().top - host.current.getBoundingClientRect().top + host.current.scrollTop;
    host.current.scrollTop = sourceTop + row.top - Math.max(0, (host.current.clientHeight - row.height) / 2);
  };
  const updateNavigation = (next: SourceNavigation | null) => {
    if (navigationBlurFrame.current != null) { cancelAnimationFrame(navigationBlurFrame.current); navigationBlurFrame.current = null; }
    navigationOwner.current = next;
    setNavigation(next);
  };
  const closeNavigation = (restoreFocus: boolean, restorePreview = true) => {
    const active = navigationOwner.current;
    if (active == null || active.lines !== lines) return;
    // Settle before focus moves: blur still sees the previous render's form.
    updateNavigation(null);
    if (restorePreview) {
      setSelection(active.before);
      if (host.current != null) host.current.scrollTop = active.scrollTop;
    }
    if (restoreFocus) host.current?.focus({ preventScroll: true });
  };
  useEffect(() => () => {
    navigationOwner.current = null;
    if (navigationBlurFrame.current != null) cancelAnimationFrame(navigationBlurFrame.current);
  }, []);
  useEffect(() => { if (navigating != null && navigationOwner.current === navigating) { lineInput.current?.focus({ preventScroll: true }); lineInput.current?.select(); } }, [navigating?.lines]);
  useEffect(() => {
    if (navigating == null) return;
    const document = host.current?.ownerDocument;
    const close = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || lineInput.current?.closest("form")?.contains(event.target)) return;
      closeNavigation(false, false);
    };
    document?.addEventListener("pointerdown", close, true);
    return () => document?.removeEventListener("pointerdown", close, true);
  }, [navigating]);
  const selectionLabel = selected == null ? "" : firstSelected === lastSelected ? `Line ${firstSelected} selected` : `Lines ${firstSelected} through ${lastSelected} selected`;
  return <div className="cw-file-code" data-wrap={wrapped || undefined} data-lines={lines != null || undefined} ref={host} dir="ltr" role="region" tabIndex={0} aria-label={`${language.id == null ? "Source" : language.label + " source"} of ${file.name}`} aria-describedby={lines == null ? undefined : hintId} onCopy={event => {
    const native = source.current?.ownerDocument.getSelection(), code = source.current?.querySelector("code");
    const focused = source.current?.ownerDocument.activeElement;
    if (code != null && native != null && !native.isCollapsed && code.contains(native.anchorNode) && code.contains(native.focusNode)) {
      event.clipboardData.setData("text/plain", native.toString()); event.preventDefault();
    } else if (selected != null && (focused === host.current || focused != null && gutter.current?.contains(focused))) {
      event.clipboardData.setData("text/plain", text.slice(lines![firstSelected - 1]!.start, lines![lastSelected - 1]!.next)); event.preventDefault();
    }
  }} onPointerDown={event => {
    if (event.target instanceof Node && source.current?.contains(event.target)) setSelection(null);
  }} onKeyDown={event => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey) return;
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "l" && lines != null) {
      event.preventDefault(); event.stopPropagation();
      if (navigating != null) { lineInput.current?.focus(); lineInput.current?.select(); }
      else updateNavigation({ lines, value: "", before: selected, scrollTop: host.current?.scrollTop ?? 0, invalid: false });
    } else if (event.key === "Escape" && !event.ctrlKey && !event.metaKey) {
      if (navigating != null) { event.preventDefault(); event.stopPropagation(); closeNavigation(true); }
      else if (selected != null) { event.preventDefault(); event.stopPropagation(); setSelection(null); drag.current = null; host.current?.focus({ preventScroll: true }); }
    }
  }}>
    {navigating == null ? null : <div className="cw-file-code__navigation"><form onSubmit={event => {
      event.preventDefault();
      if (navigationOwner.current !== navigating) return;
      const number = workspaceSourceLineNumber(navigating.value, lines!.length);
      if (number == null) { updateNavigation({ ...navigating, invalid: true }); return; }
      updateNavigation(null); selectLine(number); scrollToLine(number); host.current?.focus({ preventScroll: true });
    }} onBlurCapture={event => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      if (navigationOwner.current !== navigating) return;
      const form = event.currentTarget;
      if (navigationBlurFrame.current != null) cancelAnimationFrame(navigationBlurFrame.current);
      navigationBlurFrame.current = requestAnimationFrame(() => {
        navigationBlurFrame.current = null;
        if (navigationOwner.current !== navigating || !form.isConnected || form.contains(form.ownerDocument.activeElement)) return;
        closeNavigation(false, false);
      });
    }}>
      <div className="cw-file-code__navigation-body"><label className="cw-files-sr-status" htmlFor={inputId}>Go to line</label><div className="cw-file-code__navigation-field"><input id={inputId} aria-label="Go to line" aria-invalid={navigating.invalid || undefined} aria-describedby={`${inputId}-range ${inputId}-hint`} aria-errormessage={navigating.invalid ? `${inputId}-error` : undefined} autoComplete="off" inputMode="numeric" placeholder="Line" ref={lineInput} type="text" value={navigating.value} onChange={event => {
        const value = event.currentTarget.value, number = workspaceSourceLineNumber(value, lines!.length);
        updateNavigation({ ...navigating, value, invalid: false });
        if (number != null) { selectLine(number); scrollToLine(number); }
      }} /></div><span id={`${inputId}-range`} className="cw-file-code__navigation-range" data-empty={navigating.value.trim().length === 0 || undefined}>1–{lines!.length}</span></div>
      <button aria-label="Close go to line" title="Close go to line" type="button" onClick={() => closeNavigation(true)}><SourceNavigationCloseIcon /></button>
      <span id={`${inputId}-hint`} className="cw-files-sr-status">Negative numbers count from the end.</span>
      <span id={`${inputId}-error`} className="cw-files-sr-status" role={navigating.invalid ? "alert" : undefined}>{navigating.invalid ? "Enter a nonzero whole line number." : ""}</span>
    </form></div>}
    <div className="cw-file-code__grid">
      {lines == null ? null : <div className="cw-file-code__gutter" ref={gutter} aria-label="Source line selection" role="group" style={{ height: bounds?.height ?? lines.length * 21.6 }} onPointerMove={event => {
        const active = drag.current;
        if (active == null || active.lines !== lines || active.pointerId !== event.pointerId || source.current == null) return;
        const top = event.clientY - source.current.getBoundingClientRect().top;
        let index = rows.findIndex(row => top < row.top + row.height);
        if (index < 0) index = rows.length - 1;
        setSelection({ lines, anchor: active.anchor, end: index + 1 }); setFocusedLine({ lines, number: index + 1 });
      }} onPointerUp={event => {
        const active = drag.current;
        if (active == null || active.pointerId !== event.pointerId) return;
        drag.current = null;
        if (active.lines === lines && selected != null) gutter.current?.querySelector<HTMLButtonElement>(`[data-line="${selected.end}"]`)?.focus({ preventScroll: true });
      }} onPointerCancel={event => {
        if (drag.current?.pointerId === event.pointerId) drag.current = null;
      }} onLostPointerCapture={event => {
        if (drag.current?.pointerId === event.pointerId) drag.current = null;
      }}>
        {lines.map((line, index) => <button aria-label={`Select line ${line.number}`} aria-pressed={line.number >= firstSelected && line.number <= lastSelected} className="cw-file-code__line-number" data-line={line.number} key={line.number} style={rows[index]} tabIndex={tabLine === line.number ? 0 : -1} title={`Line ${line.number} · Shift-click to select a range`} type="button" onFocus={() => setFocusedLine({ lines, number: line.number })} onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary || drag.current != null) return;
          event.preventDefault(); event.currentTarget.focus({ preventScroll: true });
          source.current?.ownerDocument.getSelection()?.removeAllRanges();
          const anchor = event.shiftKey && selected != null ? selected.anchor : line.number;
          setSelection({ lines, anchor, end: line.number }); drag.current = { lines, anchor, pointerId: event.pointerId };
          event.currentTarget.setPointerCapture(event.pointerId);
        }} onClick={event => { if (event.detail === 0) selectLine(line.number, event.shiftKey); }} onKeyDown={event => {
          if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
          event.preventDefault(); event.stopPropagation();
          const next = event.key === "Home" ? 1 : event.key === "End" ? lines.length : Math.min(lines.length, Math.max(1, line.number + (event.key === "ArrowDown" ? 1 : -1)));
          selectLine(next, event.shiftKey, true); scrollToLine(next);
        }}>{line.number}</button>)}
      </div>}
      <div className="cw-file-code__source" style={bounds == null ? undefined : { minHeight: bounds.height }}>
        {selected == null ? null : <div aria-hidden="true" className="cw-file-code__selection" style={{ top: rows[firstSelected - 1]!.top, height: rows[lastSelected - 1]!.top + rows[lastSelected - 1]!.height - rows[firstSelected - 1]!.top }} />}
        <pre ref={source}><MessageCodeText code={text} language={language.id ?? "plaintext"} highlight={current} /></pre>
      </div>
    </div>
    {lines == null ? null : <span className="cw-files-sr-status" id={hintId}>Use line numbers to select a range. Shift extends the selection. Copy retains original line endings. Command or Control L opens Go to line.</span>}
    <span className="cw-files-sr-status" role="status">{selectionLabel}</span>
  </div>;
});
