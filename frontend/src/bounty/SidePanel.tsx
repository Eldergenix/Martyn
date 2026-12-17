import { useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Activity, AppWindowMac, Check, Columns2, Rows2, FileText, Globe, Layers, ListChecks, MessageCirclePlus, FileDiff, Ellipsis, PanelRight, PanelsTopLeft, Plus, ShieldCheck, SquareTerminal, X } from "lucide-react";
import { moveMenuFocus, usePickerMenu } from "./models/usePickerMenu";
import { arrange, insertTab, minimum, modify, relocate, stripHeight, type Destination, type Group, type Gutter, type Panel, type Rect } from "./panelLayout";
import type { usePanelTabs } from "./usePanelTabs";
import { PanelWindow } from "./PanelWindow";
import "./side-panel.css";

type Kind = Panel["kind"];
export const panes = {
  new: { label: "New tab", name: "", Icon: Plus },
  sideChat: { label: "Side chat", name: "side chat", Icon: MessageCirclePlus },
  changes: { label: "Changes", name: "changes", Icon: FileDiff },
  page: { label: "Page", name: "page", Icon: FileText },
  file: { label: "File", name: "file", Icon: FileText },
  browser: { label: "Browser", name: "browser", Icon: Globe },
  pdf: { label: "Documents", name: "document", Icon: FileText },
  artifact: { label: "Artifacts", name: "artifact", Icon: PanelsTopLeft },
  reports: { label: "Report artifacts", name: "report", Icon: Layers },
  tasks: { label: "Tasks", name: "tasks", Icon: ListChecks },
  activity: { label: "Activity", name: "activity", Icon: Activity },
  findings: { label: "Scans", name: "scans", Icon: ShieldCheck },
  terminal: { label: "Terminal", name: "terminal", Icon: SquareTerminal },
};
const widthKey = "nullwright:panel-width";
const minWidth = 320;
const minContent = 420;
const divider = 1;

function readWidth() {
  try {
    const stored = Number(localStorage.getItem(widthKey));
    if (Number.isFinite(stored) && stored >= minWidth) return stored;
  } catch { /* Resizing still works if storage is disabled. */ }
  return undefined;
}

type Tab = { id: string; kind: Kind; number: number; content: ReactNode; title?: string; context?: string };
type Dock = ReturnType<typeof usePanelTabs>;
type Props = { tabs: Tab[]; dock: Dock; active?: string };
type Drop = { target?: Destination; rect: Rect; label: string };
type Positions = ReturnType<typeof arrange>["leaves"];

function tabLabel(tab: Tab, tabs: Tab[]) {
  const title = tab.title || panes[tab.kind].label;
  const duplicate = tabs.some(t => t.id !== tab.id && t.kind === tab.kind && t.title === tab.title);
  return duplicate ? title + " " + tab.number : title;
}

const edgeLabels = { left: "Split left", right: "Split right", top: "Split above", bottom: "Split below" };

function dropAt(surface: HTMLElement, positions: Positions, source: string, x: number, y: number): Drop | undefined {
  const bounds = surface.getBoundingClientRect();
  for (const { group, rect } of positions) {
    const dx = x - bounds.left - rect.left, dy = y - bounds.top - rect.top;
    if (dx < 0 || dx > rect.width || dy < 0 || dy > rect.height) continue;
    const here = source === group.id;
    if (dy < stripHeight) {
      if (here) return;
      const strip = surface.querySelectorAll(".panelTabs")[positions.findIndex(p => p.group === group)];
      const index = Array.from(strip.children).filter(el => {
        const r = el.getBoundingClientRect();
        return x > r.left + r.width / 2;
      }).length;
      return { target: { group: group.id, index }, rect: { ...rect, height: stripHeight }, label: "Move tab here" };
    }
    const u = dx / rect.width, v = (dy - stripHeight) / (rect.height - stripHeight);
    const nearest = Math.min(u, 1 - u, v, 1 - v);
    const body = { ...rect, top: rect.top + stripHeight, height: rect.height - stripHeight };
    if (nearest > .28 || (here && group.tabs.length === 1)) {
      if (here && group.tabs.length === 1) return;
      return { target: here ? undefined : { group: group.id }, rect: body,
        label: here ? "Drag to an edge to split" : "Move tab here" };
    }
    const edge = nearest === u ? "left" : nearest === 1 - u ? "right" : nearest === v ? "top" : "bottom";
    const preview = { ...body };
    if (edge === "left" || edge === "right") {
      preview.width /= 2;
      if (edge === "right") preview.left += preview.width;
    } else {
      preview.height /= 2;
      if (edge === "bottom") preview.top += preview.height;
    }
    return { target: { group: group.id, edge }, rect: preview, label: edgeLabels[edge] };
  }
}

function limit(value: number, low: number, high: number) {
  return Math.max(low, Math.min(high, Math.round(value)));
}

export function SidePanel({ tabs, active, dock }: Props) {
  const id = useId();
  const panel = useRef<HTMLElement>(null);
  const [available, setAvailable] = useState({ width: 0, height: 0 });
  const [preferred, setPreferred] = useState(() => dock.width === null ? undefined : dock.width ?? readWidth());
  const [splitPreview, setSplitPreview] = useState<{ id: string; ratio: number }>();
  const finishDrag = useRef<((cancel?: boolean) => void) | null>(null);
  const [dragging, setDragging] = useState("");
  const [drop, setDrop] = useState<Drop>();
  const minimumWidth = Math.max(minWidth, minimum(dock.root).width + 24);
  const maximum = available.width - minContent - divider;
  const compact = maximum < minimumWidth;
  const full = compact || dock.expanded;
  const clamp = (value: number) => limit(value, minimumWidth, maximum);
  const desired = preferred ?? 415;
  const width = full ? available.width : clamp(desired < minimumWidth && minimumWidth > minWidth ? 560 : desired);
  const root = splitPreview ? modify(dock.root, splitPreview.id, p =>
    "axis" in p ? { ...p, ratio: splitPreview.ratio } : p) : dock.root;
  const { leaves, gutters } = arrange(root, width, available.height);
  const tabById = new Map(tabs.map(tab => [tab.id, tab]));

  useLayoutEffect(() => {
    const body = panel.current!.parentElement!;
    const measure = () => setAvailable({ width: body.clientWidth, height: body.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    measure();
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => () => finishDrag.current?.(true), [full, !!active]);

  // Evaluate the resulting tree: moving a pane’s only tab may free a whole row or column.
  function fits(tabId: string, target: Destination) {
    const floating = dock.floating.find(entry => entry.tab.id === tabId);
    const required = minimum(floating ? insertTab(dock.root, floating.tab, target, "preview")
      : relocate(dock.root, tabId, target, "preview"));
    return required.width <= available.width && required.height <= available.height;
  }

  function finishTabDrag() {
    setDragging("");
    setDrop(undefined);
  }
  function previewDock(tabId: string, point?: { x: number; y: number }) {
    if (!point) { finishTabDrag(); return; }
    const x = point.x - window.screenX, y = point.y - window.screenY;
    setDragging("return");
    if (x < 0 || x >= innerWidth || y < 0 || y >= innerHeight) { setDrop(undefined); return; }
    const next = active ? dropAt(panel.current!, leaves, "", x, y) : undefined;
    if (next?.target) {
      if (next.target.edge && !fits(tabId, next.target)) {
        setDrop({ ...next, target: { group: next.target.group }, label: "Move tab here" });
        return { group: next.target.group };
      }
      setDrop(next);
      return next.target;
    }
    setDrop(undefined);
    return { group: dock.focused };
  }

  function commit(value?: number) {
    setPreferred(value);
    dock.patch({ width: value ?? null });
  }

  function beginResize(event: ReactPointerEvent<HTMLDivElement>, gutter?: Gutter) {
    if (event.button !== 0 || !event.isPrimary || finishDrag.current || (gutter && gutter.low === gutter.high)) return;
    event.preventDefault();
    const { currentTarget: handle, pointerId, clientX, clientY } = event;
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(pointerId);
    setDragging(gutter?.split.id ?? "outer");
    let last: number | undefined;
    function move(e: PointerEvent) {
      if (e.pointerId !== pointerId) return;
      const delta = gutter?.split.axis === "y" ? e.clientY - clientY : e.clientX - clientX;
      if (last === undefined && !delta) return;
      if (gutter) {
        last = limit(gutter.start + delta, gutter.low, gutter.high) / gutter.span;
        setSplitPreview({ id: gutter.split.id, ratio: last });
      } else {
        last = clamp(width + (getComputedStyle(handle).direction === "rtl" ? delta : -delta));
        setPreferred(last);
      }
    }
    function end(e: PointerEvent) {
      if (e.pointerId !== pointerId) return;
      if (e.type === "pointerup") move(e);
      finish(e.type === "pointercancel");
    }
    function finish(cancel = false) {
      finishDrag.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", blur);
      handle.removeEventListener("lostpointercapture", end);
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      setDragging("");
      setSplitPreview(undefined);
      if (cancel) setPreferred(preferred);
      else if (last !== undefined) {
        if (gutter) dock.resizeSplit(gutter.split.id, last);
        else commit(last);
      }
    }
    const blur = () => finish();
    finishDrag.current = finish;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", blur);
    handle.addEventListener("lostpointercapture", end);
  }

  function separator(gutter?: Gutter) {
    const columns = gutter?.split.axis !== "y";
    const key = gutter?.split.id ?? "outer";
    const low = gutter?.low ?? minimumWidth, high = gutter?.high ?? maximum;
    const value = gutter?.start ?? width;
    function resize(next?: number) {
      if (gutter && low === high && next !== undefined) return;
      if (gutter) dock.resizeSplit(key, next === undefined ? .5 : limit(next, low, high) / gutter.span);
      else commit(next === undefined ? undefined : clamp(next));
    }
    return <div className={gutter ? "panelSplitDivider" : "panelDivider"} key={key} role="separator"
      aria-orientation={columns ? "vertical" : "horizontal"} tabIndex={0}
      aria-controls={id} aria-label={gutter ? columns ? "Resize columns" : "Resize rows" : "Resize right panel"}
      aria-valuemin={low} aria-valuemax={high} aria-valuenow={value}
      aria-valuetext={value + " pixels"} style={gutter?.rect ?? { width: divider }}
      title="Drag to resize · Double-click to reset" data-dragging={dragging === key}
      onPointerDown={e => beginResize(e, gutter)} onBlur={() => finishDrag.current?.()}
      onDoubleClick={() => resize()}
      onKeyDown={e => {
        if (e.key === "Escape") { e.preventDefault(); finishDrag.current?.(true); return; }
        if (e.altKey || e.metaKey || e.ctrlKey) return;
        finishDrag.current?.();
        const step = (e.shiftKey ? 48 : 12) * (gutter ? 1 : -1);
        if (e.key === (columns ? "ArrowLeft" : "ArrowUp")) resize(value - step);
        else if (e.key === (columns ? "ArrowRight" : "ArrowDown")) resize(value + step);
        else if (e.key === "Home") resize(low);
        else if (e.key === "End") resize(high);
        else if (e.key === "Enter") resize();
        else return;
        e.preventDefault();
      }}/>;
  }

  return <>
    {active && !full && separator()}
    <section ref={panel} id={id} className="artifactPanel" aria-label="Side panel" hidden={!active}
      data-panel-gesture={dragging || undefined} data-expanded={!!active && full}
      style={full ? undefined : { width }} onKeyDown={e => {
        if (!active || e.defaultPrevented || e.nativeEvent.isComposing) return;
        if (e.key === "Escape") {
          e.preventDefault();
          dock.patch(dock.expanded ? { expanded: false } : { hidden: true });
        }
        if (e.key === "\\" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); dock.close(active); }
      }}>
      {leaves.map(({ group, rect }) => {
        const corner = rect.top === 0 && rect.left + rect.width === width;
        return <PaneHeader key={group.id} id={id} rect={rect} group={group} dock={dock} all={tabs}
          tabs={group.tabs.map(t => tabById.get(t.id)!)}
          startDrag={() => setDragging("tab")} finishDrag={finishTabDrag}
          fits={fits} preview={(tabId, x, y) => {
            const bounds = panel.current!.getBoundingClientRect();
            if (x < bounds.left - 14 || x > bounds.right + 14 || y < bounds.top - 14 || y > bounds.bottom + 14) {
              setDrop(undefined);
              setDragging("detach");
              return "detach";
            }
            setDragging("tab");
            const next = dropAt(panel.current!, leaves, group.id, x, y);
            if (next?.target?.edge && !fits(tabId, next.target)) {
              setDrop({ rect: next.rect, label: "Enlarge the window to split" });
              return;
            }
            setDrop(next);
            return next?.target;
          }}>
          {corner && <>
            {!compact && <button className="icon" title={dock.expanded ? "Restore panel" : "Expand panel"}
              onClick={() => dock.patch({ expanded: !dock.expanded })}>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d={dock.expanded ? "M4 2v3H1m11 9v-3h3" : "M9 4h3v3m-5 5H4V9"}/>
              </svg>
            </button>}
            <button className="icon panelHide" title="Hide side panel" onClick={() => dock.patch({ hidden: true })}><PanelRight/></button>
          </>}
        </PaneHeader>;
      })}
      {tabs.map(tab => {
        const { kind, id: tabId } = tab;
        const { Icon } = panes[kind];
        const box = active && leaves.find(leaf => leaf.group.active === tabId)?.rect;
        const rect = box ? { ...box, top: box.top + stripHeight, height: Math.max(0, box.height - stripHeight) } : undefined;
        return <PanelWindow key={tabId} id={id} tabId={tabId} dock={dock} icon={<Icon/>} preview={point => previewDock(tabId, point)}
          className={kind === "tasks" || kind === "activity" ? "nwTasks" : kind === "reports" ? "nwReports" : "nwViewer"}
          rect={rect} label={tabLabel(tab, tabs)}>{tab.content}</PanelWindow>;
      })}
      {gutters.map(separator)}
      {drop && <div className="panelDrop" data-hint={!drop.target} style={drop.rect}><span>{drop.label}</span></div>}
    </section>
    {(dragging === "detach" || (dragging === "return" && !drop)) &&
      <div className="panelReturn"><AppWindowMac/>{dragging === "detach" ? "Move to new window" : "Dock in side panel"}</div>}
  </>;
}

type HeaderProps = {
  id: string; group: Group; rect: Rect; dock: Dock; tabs: Tab[]; all: Tab[]; children: ReactNode;
  startDrag: () => void; finishDrag: () => void;
  fits: (tabId: string, target: Destination) => boolean;
  preview: (tabId: string, x: number, y: number) => Destination | "detach" | undefined;
};
function PaneHeader({ id, group, rect: area, dock, tabs, all, children, startDrag, finishDrag, fits, preview }: HeaderProps) {
  const active = group.active;
  function popOut(tabId: string, point?: { screenX: number; screenY: number }) {
    const previous = group.tabs.find(t => t.id === tabId)?.bounds;
    const width = previous?.width ?? Math.max(440, area.width);
    const height = previous?.height ?? Math.max(420, area.height);
    const rect = list.current!.getBoundingClientRect();
    const x = point ? point.screenX - width / 2 : previous?.x ?? window.screenX + rect.left + 36;
    const y = point ? point.screenY - 22 : previous?.y ?? window.screenY + rect.top + 36;
    dock.detach(tabId, { x: Math.round(x), y: Math.round(y), width, height });
  }
  const { select, close } = dock;
  const move = (id: string, index: number) => dock.move(id, { group: group.id, index });
  const list = useRef<HTMLDivElement>(null);
  const focusTab = useRef(false);
  const [drag, setDrag] = useState<{ from: number; to: number; offset: number; gap: number }>();
  const activeIndex = tabs.findIndex(t => t.id === active);
  const repeated = new Set(tabs.map(t => t.kind)).size !== tabs.length;
  const abort = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => abort.current?.(), []);
  function beginReorder(e: ReactPointerEvent<HTMLButtonElement>, from: number) {
    if (!e.isPrimary || e.button !== 0 || abort.current) return;
    const { currentTarget: button, pointerId, clientX, clientY } = e;
    const strip = list.current!;
    const items = Array.from(strip.children) as HTMLElement[];
    const start = strip.scrollLeft;
    const rect = strip.getBoundingClientRect();
    const centers = items.map(el => el.offsetLeft + el.offsetWidth / 2);
    const gap = items[from].offsetWidth + 2;
    let x = clientX, y = clientY, to = from, frame = 0;
    let target: Destination | "detach" | undefined;
    const inStrip = () => y >= rect.top - 4 && y <= rect.bottom + 4 && x >= rect.left - 12 && x <= rect.right + 12;
    let moving = false;
    button.setPointerCapture(pointerId);
    function position() {
      target = preview(tabs[from].id, x, y);
      if (!inStrip()) { setDrag(undefined); return; }
      const offset = x - clientX + strip.scrollLeft - start;
      const center = centers[from] + offset;
      to = centers.filter((c, i) => i !== from && c < center).length;
      setDrag({ from, to, offset, gap });
    }
    function scroll() {
      const distance = x < rect.left + 16 ? -7 : x > rect.right - 16 ? 7 : 0;
      if (inStrip() && distance) { strip.scrollLeft += distance; position(); }
      frame = requestAnimationFrame(scroll);
    }
    function update(event: PointerEvent) {
      if (event.pointerId !== pointerId) return;
      x = event.clientX; y = event.clientY;
      if (!moving) {
        if (Math.hypot(x - clientX, y - clientY) < 5) return;
        startDrag();
        moving = true;
        frame = requestAnimationFrame(scroll);
      }
      position();
    }
    function finish(event: Event) {
      // A short or coalesced drag can deliver the final coordinate only on pointerup.
      if (event.type === "pointerup" && event instanceof PointerEvent) {
        if (event.pointerId !== pointerId) return;
        update(event);
      }
      abort.current = null;
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", update);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      button.removeEventListener("lostpointercapture", finish);
      window.removeEventListener("blur", finish);
      window.removeEventListener("keydown", cancel, true);
      if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
      setDrag(undefined);
      if (moving) finishDrag();
      if (event.type !== "pointerup" || !(event instanceof PointerEvent)) return;
      // Captured releases over an icon need not synthesize a click on its button.
      if (target === "detach") popOut(tabs[from].id, event);
      else if (target) dock.move(tabs[from].id, target);
      else if (inStrip() && to !== from) move(tabs[from].id, to);
      else if (inStrip()) select(tabs[from].id);
    }
    function cancel(event: KeyboardEvent) {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(event); }
    }
    abort.current = () => finish(new Event("cancel"));
    window.addEventListener("pointercancel", finish);
    window.addEventListener("pointermove", update);
    window.addEventListener("pointerup", finish);
    button.addEventListener("lostpointercapture", finish);
    window.addEventListener("blur", finish);
    window.addEventListener("keydown", cancel, true);
  }
  useLayoutEffect(() => {
    if (!active) return;
    const tab = list.current?.querySelector<HTMLButtonElement>('[aria-selected=true]');
    if (focusTab.current) tab?.focus({ preventScroll: true });
    focusTab.current = false;
    tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, activeIndex, tabs.length, area.width, dock.hidden]);

  function closeTab(tabId: string) {
    focusTab.current = true;
    close(tabId);
  }
  return <div className="panelHeader" style={{ ...area, height: stripHeight }}>
      <header className="panelStrip" data-focused={group.id === dock.focused}>
        <div ref={list} className="panelTabs" role="tablist" aria-label="Open panels" onFocusCapture={() => select(active)}
          data-repeated={repeated} data-reordering={!!drag}
          onWheel={e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY; }}
          onKeyDown={e => {
          if (!active || e.altKey || e.ctrlKey || e.metaKey) return;
          const index = activeIndex;
          let next: number;
          switch (e.key) {
            case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
            case "ArrowRight": next = (index + 1) % tabs.length; break;
            case "Home": next = 0; break;
            case "End": next = tabs.length - 1; break;
            case "Delete": e.preventDefault(); closeTab(active); return;
            default: return;
          }
          e.preventDefault();
          if (next === index) return;
          if (e.shiftKey) move(active, next);
          else { focusTab.current = true; select(tabs[next].id); }
        }}>
          {tabs.map((tab, index) => {
            const { kind, context, id: tabId } = tab;
            const { Icon } = panes[kind];
            const label = tabLabel(tab, all);
            const current = tabId === active;
            const offset = !drag ? 0 : index === drag.from ? drag.offset :
              index > drag.from && index <= drag.to ? -drag.gap :
              index < drag.from && index >= drag.to ? drag.gap : 0;
            return <div key={tabId} className="panelTab" role="presentation" data-current={current}
              data-moving={drag?.from === index} style={drag ? { translate: offset + "px" } : undefined}
              onAuxClick={e => { if (e.button === 1) { e.preventDefault(); closeTab(tabId); } }}>
              <button type="button" role="tab" id={id + "-tab-" + tabId} aria-controls={id + "-" + tabId}
                aria-label={label} aria-selected={current} tabIndex={current ? 0 : -1}
                title={context ? label + " · " + context : label}
                onPointerDown={e => beginReorder(e, index)}
                onDoubleClick={() => dock.patch({ expanded: !dock.expanded })}
                onClick={e => { if (!e.detail) select(tabId); }}>
                <Icon/><span>{label}</span>
                {!tab.title && !repeated && kind === "pdf" && <span className="panelShortName">Docs</span>}
                {!tab.title && !repeated && kind === "reports" && <span className="panelShortName">Reports</span>}
              </button>
              <button className="panelTabClose" tabIndex={-1} title={"Close " + label + " tab"}
                onClick={() => closeTab(tabId)}><X/></button>
            </div>;
          })}
        </div>
        {(dock.docked.length > 1 || tabs[0]?.kind !== "new") && <>
          <button className="icon" title="New tab" onClick={() => dock.add({ kind: "new" }, group.id)}><Plus/></button>
          <PanelPicker group={group} tabs={all} dock={dock} fits={fits} popOut={() => popOut(active)}/>
        </>}
        <div className="spacer"/>
        {children}
      </header>
    </div>;
}

function PanelPicker({ group, tabs, dock, fits, popOut }: Pick<HeaderProps, "group" | "tabs" | "dock" | "fits"> & { popOut: () => void }) {
  const { active } = group;
  const right = { group: group.id, edge: "right" } as const;
  const below = { group: group.id, edge: "bottom" } as const;
  const id = useId();
  const { anchor, trigger, panel, show, close, host } = usePickerMenu("end");
  useLayoutEffect(() => {
    if (anchor) {
      const buttons = panel.current;
      buttons?.querySelector("button")?.focus();
    }
  }, [anchor, panel]);

  return <>
    <button ref={trigger} className="icon" title="Add panel tab" aria-haspopup="menu"
      aria-expanded={!!anchor} aria-controls={anchor ? id : undefined}
      onClick={() => anchor ? close() : show()} onKeyDown={e => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); show(); }
      }}>
      <Ellipsis/>
    </button>
    {active && anchor && host && createPortal(<div className="mpMenu panelMenu" ref={panel} id={id} role="menu"
      style={anchor} aria-label="Add or switch panel" onKeyDown={e => {
        if (e.key === "Tab" || e.key === "Escape") close();
        else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
          moveMenuFocus(e.currentTarget, e.key, e.target as HTMLElement);
        } else return;
        e.preventDefault();
        e.stopPropagation();
      }}>
      {(Object.keys(panes) as Kind[]).filter(kind => kind !== "file" && kind !== "new").map(kind => {
        const { Icon, name } = panes[kind];
        return <button key={kind} role="menuitem" tabIndex={-1} onClick={() => { close(); dock.add({ kind }, group.id); }}>
          <Icon/>New {name} tab
        </button>;
      })}
      <hr/>
      <button role="menuitem" tabIndex={-1} onClick={() => { close(); popOut(); }}>
        <AppWindowMac/>Move to new window
      </button>
      {group.tabs.length > 1 && <>
        <button role="menuitem" tabIndex={-1} disabled={!fits(active, right)}
          onClick={() => { close(); dock.move(active, right); }}>
          <Columns2/>Split right
        </button>
        <button role="menuitem" tabIndex={-1} disabled={!fits(active, below)}
          onClick={() => { close(); dock.move(active, below); }}>
          <Rows2/>Split below
        </button>
      </>}
      {group.tabs.length < dock.docked.length && <button role="menuitem" tabIndex={-1} onClick={() => { close(); dock.merge(active); }}>
        <PanelsTopLeft/>Merge all tabs
      </button>}
      <div className="panelMenuHeading">Open tabs</div>
      {tabs.map(tab => {
        const { Icon } = panes[tab.kind];
        const label = tabLabel(tab, tabs);
        return <button key={tab.id} role="menuitem" tabIndex={-1} title={label} aria-current={tab.id === active}
          onClick={() => { close(); dock.select(tab.id); }}>
          <Icon/><span>{label}</span>{tab.id === active && <Check/>}
        </button>;
      })}
    </div>, host)}
  </>;
}
