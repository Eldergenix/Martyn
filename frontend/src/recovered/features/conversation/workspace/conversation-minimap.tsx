import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { SandAnchoredTooltip } from "../../../ui/sand-floating-primitives";
import { MINIMAP_CONTENT_WIDTH, MINIMAP_MIN_GUTTER, MINIMAP_MIN_TURNS, createMinimapProjectionCache, minimapCurrentRange, minimapGroups, projectMinimapTurns, type MinimapTurn } from "./conversation-minimap-model";
import type { ConversationTranscriptEntry } from "./model";
import "./conversation-minimap.css";

const USER_ROW_SELECTOR = '.sand-message-row[data-role="user"][data-entry-id]';
const PREVIEW_OPEN_MS = 80;    // Notra HOVER_OPEN_DELAY_MS
const PREVIEW_CLOSE_MS = 100;  // Notra HOVER_CLOSE_DELAY_MS
const FLASH_MS = 1000;         // Codex `se`
const FLASH_MOUNT_DEADLINE_MS = 1000; // a windowed target row mounts on a later commit; wait up to this long for it
const SPY_TOP_MARGIN = 16;     // Codex rootMargin: -16px 0 0 0

export interface ConversationMinimapProps {
  readonly entries: readonly ConversationTranscriptEntry[];
  /** The scroll viewport's parent; the rail is portaled beside the thread like Codex's rail. */
  readonly host: HTMLElement | null;
  readonly viewportRef: RefObject<HTMLDivElement | null>;
  readonly scrollToEntry: (entryId: string, options: { readonly align: "start" }) => boolean;
}

function userRows(viewport: HTMLElement): HTMLElement[] {
  return [...viewport.querySelectorAll<HTMLElement>(USER_ROW_SELECTOR)];
}
function userRow(viewport: HTMLElement, entryId: string): HTMLElement | undefined {
  return userRows(viewport).find(row => row.dataset.entryId === entryId);
}
function itemButton(list: HTMLElement | null, turnId: string): HTMLElement | undefined {
  return list == null ? undefined : [...list.querySelectorAll<HTMLElement>(".sand-minimap__item")].find(button => button.dataset.turnId === turnId);
}
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Codex's 1s bubble flash on the navigated prompt. A windowed row mounts on a later commit, so the flash waits for it. */
export function flashUserRow(viewport: HTMLElement, entryId: string, options: { readonly deadlineMs?: number; readonly durationMs?: number } = {}): () => void {
  const deadline = now() + (options.deadlineMs ?? FLASH_MOUNT_DEADLINE_MS);
  let frame: number | null = null;
  let timer: number | null = null;
  let flashed: HTMLElement | null = null;
  const attempt = () => {
    frame = null;
    const bubble = userRow(viewport, entryId)?.querySelector<HTMLElement>('.sand-message[data-role="user"]');
    if (bubble == null) { if (now() < deadline) frame = window.requestAnimationFrame(attempt); return; }
    for (const previous of viewport.querySelectorAll<HTMLElement>("[data-minimap-flash]")) previous.removeAttribute("data-minimap-flash");
    bubble.setAttribute("data-minimap-flash", "");
    flashed = bubble;
    timer = window.setTimeout(() => { bubble.removeAttribute("data-minimap-flash"); timer = null; flashed = null; }, options.durationMs ?? FLASH_MS);
  };
  attempt();
  return () => {
    if (frame != null) window.cancelAnimationFrame(frame);
    if (timer != null) window.clearTimeout(timer);
    flashed?.removeAttribute("data-minimap-flash");
    frame = null; timer = null; flashed = null;
  };
}

/** Codex thread-user-message-navigation-rail: markers for every prompt, scroll spy, scrub, preview. */
export function ConversationMinimap({ entries, host, viewportRef, scrollToEntry }: ConversationMinimapProps): ReactNode {
  const cache = useRef(createMinimapProjectionCache()).current;
  const turns = useMemo(() => projectMinimapTurns(entries, cache), [entries, cache]);
  const order = useMemo(() => turns.map(turn => turn.id), [turns]);
  const orderKey = order.join("\0");
  const orderRef = useRef(order);
  orderRef.current = order;
  const [gutterOk, setGutterOk] = useState(false);
  const [current, setCurrent] = useState<readonly string[]>(() => order.length ? [order[order.length - 1]!] : []);
  const [hovered, setHovered] = useState<string | null>(null);
  const [scrubTarget, setScrubTarget] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ turn: MinimapTurn; anchor: HTMLElement } | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrubRef = useRef<{ pointerId: number; itemId: string } | null>(null);
  // A press navigates at once; the browser's trailing click on the captured button must not repeat it.
  const pointerNavigated = useRef(false);
  const previewTimer = useRef<number | null>(null);
  const flashCancel = useRef<(() => void) | null>(null);
  const currentRef = useRef(current);
  currentRef.current = current;

  // Codex `h`: the rail needs 48px of gutter beside the thread column.
  useLayoutEffect(() => {
    if (host == null) { setGutterOk(false); return; }
    const measure = () => setGutterOk((host.getBoundingClientRect().width - MINIMAP_CONTENT_WIDTH) / 2 >= MINIMAP_MIN_GUTTER);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [host]);

  const schedulePreview = useCallback((next: { turn: MinimapTurn; anchor: HTMLElement } | null, delay: number) => {
    if (previewTimer.current != null) window.clearTimeout(previewTimer.current);
    if (delay <= 0) { setPreview(next); return; }
    previewTimer.current = window.setTimeout(() => { previewTimer.current = null; setPreview(next); }, delay);
  }, []);

  // Keep the current band inside the live turn list; a fresh thread follows its latest prompt.
  // A changed list also drops hover, scrub and preview state so no stale anchor outlives its marker.
  useEffect(() => {
    const live = orderRef.current;
    setCurrent(previous => {
      const kept = previous.filter(id => live.includes(id));
      if (kept.length > 0) return kept.length === previous.length ? previous : kept;
      return live.length ? [live[live.length - 1]!] : [];
    });
    setHovered(null);
    setScrubTarget(null);
    scrubRef.current = null;
    pointerNavigated.current = false;
    schedulePreview(null, 0);
  }, [orderKey, schedulePreview]);

  // Scroll spy over the mounted prompt rows (IntersectionObserver with Codex's -16px top margin,
  // or row geometry where the observer is unavailable).
  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport == null || orderRef.current.length < MINIMAP_MIN_TURNS) return;
    const apply = (visible: ReadonlySet<string>, fallback?: string) => {
      setCurrent(previous => {
        const next = minimapCurrentRange(visible, orderRef.current, visible.size === 0 && fallback != null ? [fallback] : previous);
        return next.length === previous.length && next.every((id, index) => id === previous[index]) ? previous : next;
      });
    };
    const geometry = () => {
      const bounds = viewport.getBoundingClientRect();
      const top = bounds.top + SPY_TOP_MARGIN;
      const visible = new Set<string>();
      let above: string | undefined;
      for (const row of userRows(viewport)) {
        const id = row.dataset.entryId!;
        const rect = row.getBoundingClientRect();
        if (rect.bottom > top && rect.top < bounds.bottom) visible.add(id);
        else if (rect.top <= top) above = id;
      }
      apply(visible, above ?? orderRef.current[0]);
    };
    if (typeof IntersectionObserver === "undefined") {
      geometry();
      viewport.addEventListener("scroll", geometry, { passive: true });
      const mutations = typeof MutationObserver === "undefined" ? null : new MutationObserver(geometry);
      mutations?.observe(viewport, { childList: true, subtree: true });
      return () => { viewport.removeEventListener("scroll", geometry); mutations?.disconnect(); };
    }
    const inView = new Set<string>();
    const observed = new Set<HTMLElement>();
    const observer = new IntersectionObserver(records => {
      for (const record of records) {
        const id = (record.target as HTMLElement).dataset.entryId;
        if (id == null) continue;
        if (record.isIntersecting) inView.add(id); else inView.delete(id);
      }
      let above: string | undefined;
      if (inView.size === 0) {
        const top = viewport.getBoundingClientRect().top + SPY_TOP_MARGIN;
        for (const row of userRows(viewport)) if (row.getBoundingClientRect().top <= top) above = row.dataset.entryId;
      }
      apply(inView, above);
    }, { root: viewport, rootMargin: `-${SPY_TOP_MARGIN}px 0px 0px 0px` });
    const sync = () => {
      const rows = new Set(userRows(viewport));
      for (const row of rows) if (!observed.has(row)) { observed.add(row); observer.observe(row); }
      for (const row of observed) if (!rows.has(row)) { observed.delete(row); observer.unobserve(row); inView.delete((row as HTMLElement).dataset.entryId ?? ""); }
    };
    sync();
    const mutations = typeof MutationObserver === "undefined" ? null : new MutationObserver(sync);
    mutations?.observe(viewport, { childList: true, subtree: true });
    return () => { observer.disconnect(); mutations?.disconnect(); };
  }, [viewportRef, orderKey]);

  useEffect(() => () => {
    if (previewTimer.current != null) window.clearTimeout(previewTimer.current);
    flashCancel.current?.();
    flashCancel.current = null;
  }, []);

  const navigate = useCallback((turn: MinimapTurn) => {
    scrollToEntry(turn.entryId, { align: "start" });
    flashCancel.current?.();
    const viewport = viewportRef.current;
    flashCancel.current = viewport == null ? null : flashUserRow(viewport, turn.entryId);
  }, [scrollToEntry, viewportRef]);

  const itemAt = useCallback((target: EventTarget | null): { turn: MinimapTurn; button: HTMLElement } | null => {
    const button = target instanceof Element ? target.closest<HTMLElement>(".sand-minimap__item") : null;
    const turn = button == null ? undefined : turns.find(candidate => candidate.id === button.dataset.turnId);
    return button != null && turn != null ? { turn, button } : null;
  }, [turns]);

  const onPointerDownCapture = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const hit = itemAt(event.target);
    if (hit == null) return;
    scrubRef.current = { pointerId: event.pointerId, itemId: hit.turn.id };
    hit.button.setPointerCapture?.(event.pointerId);
    setScrubTarget(hit.turn.id);
    schedulePreview({ turn: hit.turn, anchor: hit.button }, 0);
    pointerNavigated.current = true;
    navigate(hit.turn);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const scrub = scrubRef.current;
    if (scrub == null) {
      const hit = itemAt(event.target);
      setHovered(hit?.turn.id ?? null);
      return;
    }
    if (scrub.pointerId !== event.pointerId) return;
    if (event.buttons % 2 === 0) { endScrub(event.pointerId); return; }
    const list = event.currentTarget;
    const bounds = list.getBoundingClientRect();
    const under = document.elementFromPoint?.(bounds.left + bounds.width / 2, Math.max(bounds.top, Math.min(event.clientY, bounds.bottom - 1)));
    const hit = itemAt(under ?? null);
    if (hit == null || hit.turn.id === scrub.itemId) return;
    scrubRef.current = { ...scrub, itemId: hit.turn.id };
    setScrubTarget(hit.turn.id);
    schedulePreview({ turn: hit.turn, anchor: hit.button }, 0);
    navigate(hit.turn);
  };
  const endScrub = (pointerId: number) => {
    const scrub = scrubRef.current;
    if (scrub == null || scrub.pointerId !== pointerId) return;
    scrubRef.current = null;
    setScrubTarget(null);
    const button = itemButton(listRef.current, scrub.itemId);
    if (button?.hasPointerCapture?.(pointerId)) button.releasePointerCapture?.(pointerId);
  };
  const onPointerUpCapture = (event: ReactPointerEvent<HTMLDivElement>) => endScrub(event.pointerId);
  // No click follows a cancelled pointer, so the press's navigation stands alone.
  const onPointerCancelCapture = (event: ReactPointerEvent<HTMLDivElement>) => { pointerNavigated.current = false; endScrub(event.pointerId); };
  const onItemClick = (turn: MinimapTurn) => {
    if (pointerNavigated.current) { pointerNavigated.current = false; return; }
    navigate(turn);
  };
  const onPointerLeave = () => { setHovered(null); if (scrubRef.current == null) schedulePreview(null, PREVIEW_CLOSE_MS); };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    pointerNavigated.current = false;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const hit = itemAt(event.target);
    if (hit == null) return;
    const next = turns[hit.turn.index + (event.key === "ArrowDown" ? 1 : -1)];
    if (next == null) return;
    event.preventDefault();
    itemButton(listRef.current, next.id)?.focus();
  };

  if (host == null || !gutterOk || turns.length < MINIMAP_MIN_TURNS) return null;
  const previewOpen = preview != null && preview.anchor.isConnected;
  const emphasis = scrubTarget ?? hovered;
  const emphasisIndex = emphasis == null ? -1 : order.indexOf(emphasis);
  const firstCurrent = order.findIndex(id => current.includes(id));
  const previous = firstCurrent > 0 ? turns[firstCurrent - 1] : undefined;
  const next = firstCurrent >= 0 && firstCurrent < turns.length - 1 ? turns[firstCurrent + 1] : undefined;
  const chevron = <svg aria-hidden="true" viewBox="0 0 10 6"><path d="M.75 5.25 5 1l4.25 4.25" /></svg>;
  const rail = <nav aria-label="User messages" className="sand-minimap">
    <button aria-label="Previous turn" className="sand-minimap__nav" data-direction="previous" disabled={previous == null} onClick={() => { if (previous) navigate(previous); }} title="Previous turn" type="button">{chevron}</button>
    <div className="sand-minimap__list" data-scrubbing={scrubTarget != null || undefined} onKeyDown={onKeyDown} onLostPointerCapture={event => endScrub(event.pointerId)} onPointerCancelCapture={onPointerCancelCapture} onPointerDownCapture={onPointerDownCapture} onPointerLeave={onPointerLeave} onPointerMove={onPointerMove} onPointerUpCapture={onPointerUpCapture} ref={listRef}>
      {minimapGroups(turns).map((group, groupIndex) => <div className="sand-minimap__group" key={groupIndex} style={{ height: group.length * 10 }}>
        {group.map(turn => {
          const distance = emphasisIndex >= 0 ? Math.abs(turn.index - emphasisIndex) : -1;
          return <button aria-current={current.includes(turn.id) ? "true" : undefined} aria-describedby={preview?.turn.id === turn.id ? `sand-minimap-preview-${turn.id}` : undefined}
            aria-label={`Jump to user message ${turn.index + 1}`} className="sand-minimap__item" data-scrub-target={scrubTarget === turn.id || undefined} data-turn-id={turn.id} key={turn.id}
            onClick={() => onItemClick(turn)}
            onFocus={event => schedulePreview({ turn, anchor: event.currentTarget }, 0)}
            onBlur={() => schedulePreview(null, 0)}
            onPointerEnter={event => { setHovered(turn.id); if (scrubRef.current == null) schedulePreview({ turn, anchor: event.currentTarget }, PREVIEW_OPEN_MS); }}
            type="button">
            <span className="sand-minimap__marker" data-neighbor-distance={distance >= 0 && distance <= 3 ? distance : undefined}><span className="sand-minimap__line" /></span>
          </button>;
        })}
      </div>)}
    </div>
    <button aria-label="Next turn" className="sand-minimap__nav" data-direction="next" disabled={next == null} onClick={() => { if (next) navigate(next); }} title="Next turn" type="button">{chevron}</button>
    {!previewOpen ? null : <SandAnchoredTooltip anchor={preview.anchor} aside={`${preview.turn.index + 1} / ${turns.length}`} description={preview.turn.description ?? (preview.turn.attachmentCount > 0 ? `${preview.turn.attachmentCount} attachment${preview.turn.attachmentCount === 1 ? "" : "s"}` : "No response yet")} className="sand-minimap__preview" id={`sand-minimap-preview-${preview.turn.id}`} offset={0} open placement="right" title={preview.turn.title} />}
  </nav>;
  return createPortal(rail, host);
}
