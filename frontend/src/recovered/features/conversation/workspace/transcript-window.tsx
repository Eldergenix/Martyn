import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createTranscriptWindowLayout, selectTranscriptWindowRows, transcriptRowAtOffset, transcriptScrollOffsetForAnchor, transcriptWindowRange, type TranscriptWindowEntry, type TranscriptWindowLayout } from "./transcript-window-layout";
import "./transcript-window.css";

const WINDOW_THRESHOLD = 60;
const OVERSCAN_PX = 800;

interface ViewportMetrics { top: number; height: number; width: number; contentTop: number }
interface ReadingAnchor { id: string; offset: number }

export function useTranscriptWindow({ conversationKey, entries, viewportRef, followLatestRef, topInset, bottomInset, isAgentRunning, keyboardWidgetEntryId }: {
  conversationKey: string;
  entries: readonly TranscriptWindowEntry[];
  viewportRef: RefObject<HTMLDivElement | null>;
  followLatestRef: RefObject<boolean>;
  topInset: number;
  bottomInset: number;
  isAgentRunning: boolean;
  keyboardWidgetEntryId: string | null;
}) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const scopeRef = useRef(conversationKey);
  const sizesRef = useRef(new Map<string, number>());
  const rowElementsRef = useRef(new Map<string, HTMLDivElement>());
  const observerRef = useRef<ResizeObserver | null>(null);
  const anchorRef = useRef<ReadingAnchor | null>(null);
  const editedRowsRef = useRef(new Set<string>());
  const navigationRef = useRef<{ id: string; align: "center" | "start" } | null>(null);
  const correctionRef = useRef<number | null>(null);
  const metricsRef = useRef<ViewportMetrics>({ top: 0, height: 800, width: 690, contentTop: 28 });
  const frameRef = useRef<number | null>(null);
  const [revision, setRevision] = useState(0);
  const [sizeRevision, setSizeRevision] = useState(0);
  if (scopeRef.current !== conversationKey) {
    scopeRef.current = conversationKey;
    sizesRef.current.clear();
    anchorRef.current = null;
    editedRowsRef.current.clear();
    navigationRef.current = null;
    followLatestRef.current = true;
  }
  const layout = useMemo(() => {
    const next = createTranscriptWindowLayout(entries, sizesRef.current, metricsRef.current.width);
    // Reuse estimates until a row is measured; streaming should not repeatedly
    // scan the text of every offscreen historical message.
    for (const row of next.rows) if (!sizesRef.current.has(row.id)) sizesRef.current.set(row.id, row.size);
    return next;
  }, [conversationKey, entries, sizeRevision]);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const windowed = entries.length > WINDOW_THRESHOLD;
  const windowedRef = useRef(windowed);
  windowedRef.current = windowed;
  const insetsRef = useRef({ top: topInset, bottom: bottomInset });
  insetsRef.current = { top: topInset, bottom: bottomInset };

  const rangeForViewport = useCallback((currentLayout: TranscriptWindowLayout, metrics: ViewportMetrics) => {
    if (!windowedRef.current) return { start: 0, end: currentLayout.rows.length };
    const usableHeight = Math.max(1, metrics.height - insetsRef.current.top - insetsRef.current.bottom);
    const navigationPosition = navigationRef.current == null ? undefined : currentLayout.positions.get(navigationRef.current.id);
    const navigationRow = navigationPosition == null ? undefined : currentLayout.rows[navigationPosition];
    const readingAnchor = anchorRef.current;
    const anchorPosition = readingAnchor == null ? undefined : currentLayout.positions.get(readingAnchor.id);
    const anchorRow = anchorPosition == null ? undefined : currentLayout.rows[anchorPosition];
    const top = navigationRow != null
      ? navigationRow.start + navigationRow.size / 2 - usableHeight / 2
      : followLatestRef.current
        ? Math.max(0, currentLayout.totalSize - usableHeight)
        : anchorRow != null
          ? anchorRow.start + readingAnchor!.offset + insetsRef.current.top
          : metrics.top - metrics.contentTop + insetsRef.current.top;
    return transcriptWindowRange(currentLayout, top, usableHeight, OVERSCAN_PX);
  }, [followLatestRef]);
  const range = rangeForViewport(layout, metricsRef.current);
  const rangeRef = useRef(range);
  rangeRef.current = range;

  const captureAnchor = useCallback(() => {
    if (followLatestRef.current) { anchorRef.current = null; return; }
    const currentLayout = layoutRef.current;
    const metrics = metricsRef.current;
    const position = transcriptRowAtOffset(currentLayout, metrics.top - metrics.contentTop + insetsRef.current.top);
    const row = currentLayout.rows[position];
    anchorRef.current = row == null ? null : { id: row.id, offset: metrics.top - metrics.contentTop - row.start };
  }, [followLatestRef]);

  const readMetrics = useCallback(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (viewport == null || content == null) return metricsRef.current;
    return {
      top: viewport.scrollTop,
      height: viewport.clientHeight,
      width: content.clientWidth,
      contentTop: content.offsetTop,
    };
  }, [viewportRef]);

  const collectPinnedPositions = useCallback(() => {
    const viewport = viewportRef.current;
    const currentLayout = layoutRef.current;
    const pinned = new Set<number>();
    const pinElement = (element: Element | null): number | undefined => {
      const row = element?.closest<HTMLElement>("[data-transcript-entry-id]");
      if (row == null || viewport?.contains(row) !== true) return;
      const position = currentLayout.positions.get(row.dataset.transcriptEntryId ?? "");
      if (position != null) pinned.add(position);
      return position;
    };
    if (keyboardWidgetEntryId != null) {
      const position = currentLayout.positions.get(keyboardWidgetEntryId);
      if (position != null) pinned.add(position);
    }
    // Inline email/widget/secret inputs own local state. Keep edited cards
    // mounted until the conversation changes so scrolling cannot discard it.
    for (const id of editedRowsRef.current) {
      const position = currentLayout.positions.get(id);
      if (position != null) pinned.add(position);
    }
    pinElement(typeof document === "undefined" ? null : document.activeElement);
    for (const element of viewport?.querySelectorAll(".sand-message-action-anchor--menu-open, .sand-message-hover-actions [aria-expanded='true']") ?? []) pinElement(element);
    const selection = typeof window === "undefined" ? null : window.getSelection();
    if (selection != null && !selection.isCollapsed) {
      const from = pinElement(selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode?.parentElement ?? null);
      const to = pinElement(selection.focusNode instanceof Element ? selection.focusNode : selection.focusNode?.parentElement ?? null);
      // Keep the selected span intact while the user scrolls or copies it.
      if (from != null && to != null) for (let position = Math.min(from, to); position <= Math.max(from, to); position += 1) pinned.add(position);
    }
    return pinned;
  }, [keyboardWidgetEntryId, viewportRef]);
  const pinnedRef = useRef(new Set<number>());
  const pinned = collectPinnedPositions();
  pinnedRef.current = pinned;
  const rows = selectTranscriptWindowRows(layout, range, pinned);

  const updateWindow = useCallback(() => {
    frameRef.current = null;
    const metrics = readMetrics();
    metricsRef.current = metrics;
    captureAnchor();
    const next = rangeForViewport(layoutRef.current, metrics);
    const pins = collectPinnedPositions();
    if (next.start !== rangeRef.current.start || next.end !== rangeRef.current.end || pins.size !== pinnedRef.current.size || [...pins].some((position) => !pinnedRef.current.has(position))) setRevision((value) => value + 1);
  }, [captureAnchor, collectPinnedPositions, rangeForViewport, readMetrics]);
  const scheduleWindowUpdate = useCallback(() => {
    if (frameRef.current == null) frameRef.current = requestAnimationFrame(updateWindow);
  }, [updateWindow]);

  const setScrollTop = useCallback((top: number) => {
    const viewport = viewportRef.current;
    if (viewport == null) return;
    const next = Math.max(0, Math.min(top, viewport.scrollHeight - viewport.clientHeight));
    if (Math.abs(viewport.scrollTop - next) > .5) {
      correctionRef.current = next;
      viewport.scrollTop = next;
    }
    metricsRef.current = readMetrics();
  }, [readMetrics, viewportRef]);

  const scrollToEntry = useCallback((entryId: string, options?: { readonly align?: "center" | "start" }): boolean => {
    if (!layoutRef.current.positions.has(entryId)) return false;
    followLatestRef.current = false;
    navigationRef.current = { id: entryId, align: options?.align ?? "center" };
    // Search, replies, and palette effects can request rows before they exist.
    // A commit mounts the target and centers its measured height without flushSync.
    setRevision((value) => value + 1);
    return true;
  }, [followLatestRef]);

  const onScroll = useCallback(() => {
    const viewport = viewportRef.current;
    if (viewport == null) return;
    const correcting = correctionRef.current != null && Math.abs(viewport.scrollTop - correctionRef.current) <= 1;
    correctionRef.current = null;
    if (!correcting) followLatestRef.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 2;
    metricsRef.current = readMetrics();
    captureAnchor();
    scheduleWindowUpdate();
  }, [captureAnchor, followLatestRef, readMetrics, scheduleWindowUpdate, viewportRef]);

  const onInput = useCallback((target: EventTarget | null) => {
    if (!(target instanceof Element)) return;
    const row = target.closest<HTMLElement>("[data-transcript-entry-id]");
    if (row != null && viewportRef.current?.contains(row) && row.dataset.transcriptEntryId != null) editedRowsRef.current.add(row.dataset.transcriptEntryId);
  }, [viewportRef]);

  const measureRows = useCallback((elements: Iterable<HTMLDivElement>) => {
    let changed = false;
    for (const element of elements) {
      const id = element.dataset.transcriptEntryId;
      if (id == null || !element.isConnected) continue;
      const size = element.getBoundingClientRect().height;
      const previous = sizesRef.current.get(id);
      if (previous == null || Math.abs(previous - size) > .5) {
        sizesRef.current.set(id, size);
        changed = true;
      }
    }
    if (changed) setSizeRevision((value) => value + 1);
    return changed;
  }, []);

  const measureElement = useCallback((id: string, element: HTMLDivElement | null) => {
    const previous = rowElementsRef.current.get(id);
    if (previous != null) observerRef.current?.unobserve(previous);
    if (element == null) rowElementsRef.current.delete(id);
    else {
      rowElementsRef.current.set(id, element);
      observerRef.current?.observe(element);
    }
  }, []);

  useLayoutEffect(() => {
    if (typeof ResizeObserver !== "function") return;
    const viewport = viewportRef.current;
    const content = contentRef.current;
    const observer = new ResizeObserver((changes) => {
      const metrics = readMetrics();
      const widthChanged = Math.abs(metrics.width - metricsRef.current.width) > 1;
      if (widthChanged) {
        sizesRef.current.clear();
        metricsRef.current = metrics;
        setSizeRevision((value) => value + 1);
      }
      const sizeChanged = measureRows(changes.flatMap((change) => change.target instanceof HTMLDivElement && change.target.dataset.transcriptEntryId != null ? [change.target] : []));
      // New image/PDF/card heights also affect short, unwindowed chats.
      if (sizeChanged || widthChanged || metrics.height !== metricsRef.current.height) setRevision((value) => value + 1);
      scheduleWindowUpdate();
    });
    observerRef.current = observer;
    if (viewport != null) observer.observe(viewport);
    if (content != null) observer.observe(content);
    for (const element of rowElementsRef.current.values()) observer.observe(element);
    return () => {
      observer.disconnect();
      if (observerRef.current === observer) observerRef.current = null;
      if (frameRef.current != null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, [measureRows, readMetrics, scheduleWindowUpdate, viewportRef]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (viewport == null) return;
    const metrics = readMetrics();
    const widthChanged = Math.abs(metrics.width - metricsRef.current.width) > 1;
    metricsRef.current = metrics;
    if (widthChanged) {
      sizesRef.current.clear();
      setSizeRevision((value) => value + 1);
    }
    const heightsChanged = measureRows(rowElementsRef.current.values());
    const navigationPosition = navigationRef.current == null ? undefined : layout.positions.get(navigationRef.current.id);
    const navigationRow = navigationPosition == null ? undefined : layout.rows[navigationPosition];
    if (navigationRow != null) {
      const element = rowElementsRef.current.get(navigationRow.id);
      const size = element?.getBoundingClientRect().height ?? navigationRow.size;
      const center = (topInset + viewport.clientHeight - bottomInset) / 2;
      // Codex rail navigation lands a prompt 16px under the header; the top inset carries the 40px fade clearance.
      const startOffset = Math.max(0, topInset - 24);
      setScrollTop(navigationRef.current?.align === "start" ? metricsRef.current.contentTop + navigationRow.start - startOffset : metricsRef.current.contentTop + navigationRow.start + size / 2 - center);
      if (!heightsChanged) navigationRef.current = null;
    } else if (followLatestRef.current) setScrollTop(viewport.scrollHeight - viewport.clientHeight);
    else if (anchorRef.current != null) {
      const top = transcriptScrollOffsetForAnchor(layout, anchorRef.current.id, anchorRef.current.offset, metricsRef.current.contentTop);
      if (top != null) setScrollTop(top);
    }
    captureAnchor();
    const next = rangeForViewport(layout, metricsRef.current);
    if (next.start !== rangeRef.current.start || next.end !== rangeRef.current.end) setRevision((value) => value + 1);
  }, [bottomInset, captureAnchor, conversationKey, followLatestRef, isAgentRunning, layout, measureRows, rangeForViewport, readMetrics, revision, setScrollTop, topInset]);

  return { contentRef, windowed, totalSize: layout.totalSize, rows, measureElement, onScroll, onInput, scrollToEntry, scheduleWindowUpdate };
}

export function TranscriptWindowItem({ id, index, entryCount, previousKind, previousTrailing, windowed, start, measureElement, children }: {
  id: string;
  index: number;
  entryCount: number;
  previousKind?: string;
  previousTrailing: number;
  windowed: boolean;
  start: number;
  measureElement(id: string, element: HTMLDivElement | null): void;
  children: ReactNode;
}) {
  const ref = useCallback((element: HTMLDivElement | null) => measureElement(id, element), [id, measureElement]);
  const style = { "--transcript-previous-trailing": `${previousTrailing}px`, ...(windowed ? { position: "absolute", top: start, width: "100%" } : {}) } as CSSProperties;
  return <div aria-posinset={index + 1} aria-setsize={entryCount} className="sand-transcript-item" data-first={index === 0 || undefined} data-previous-kind={previousKind} data-transcript-entry-id={id} ref={ref} role="listitem" style={style}>{children}</div>;
}
