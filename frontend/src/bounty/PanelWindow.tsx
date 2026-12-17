import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowDownLeft, GripVertical } from "lucide-react";
import type { usePanelTabs } from "./usePanelTabs";
import type { Destination, Rect } from "./panelLayout";

type Dock = ReturnType<typeof usePanelTabs>;
type Point = { x: number; y: number };
type Props = {
  id: string; label: string; icon: ReactNode; dock: Dock; rect?: Rect;
  className: string; tabId: string; children: ReactNode;
  preview(point?: Point): Destination | undefined;
};

function mirrorTheme(doc: Document) {
  const source = document.documentElement;
  const sync = () => {
    doc.documentElement.dataset.theme = source.dataset.theme;
    doc.documentElement.lang = source.lang;
  };
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(source, { attributes: true, attributeFilter: ["data-theme", "lang"] });
  for (const node of document.head.querySelectorAll("style, link[rel=stylesheet]")) {
    const copy = node.cloneNode(true) as HTMLLinkElement | HTMLStyleElement;
    if (node instanceof HTMLLinkElement) (copy as HTMLLinkElement).href = node.href;
    doc.head.append(copy);
  }
  return () => observer.disconnect();
}

// A stable portal target moves with the tab. Switching windows never creates a
// second Workspace, task store, document parser or browser session.
export function PanelWindow({ id, label, icon, dock, rect, className, tabId, children, preview }: Props) {
  const holder = useRef<HTMLDivElement>(null);
  const [surface] = useState(() => document.createElement("div"));
  const [header, setHeader] = useState<HTMLElement>();
  const floating = dock.floating.find(entry => entry.tab.id === tabId);
  const cancel = useRef<(() => void) | undefined>(undefined);
  const detached = !!floating;
  useLayoutEffect(() => {
    surface.className = "panelContent " + className;
  }, [surface, className]);
  useLayoutEffect(() => {
    const slot = holder.current!;
    if (!floating) {
      slot.append(surface);
      setHeader(undefined);
      return;
    }
    const box = floating.tab.bounds ?? { x: window.screenX + 60, y: window.screenY + 60, width: 500, height: 600 };
    const name = "nw-pane:" + tabId + ":" + [box.x, box.y, box.width, box.height].map(Math.round).join(",");
    const child = window.open("about:blank", name);
    if (!child) {
      dock.dockBack(tabId);
      return;
    }
    const doc = child.document;
    const stop = mirrorTheme(doc);
    doc.body.className = "nw " + dock.bridge.platform + " nwWindow";
    const bar = doc.createElement("header");
    bar.className = "windowStrip";
    const frame = doc.createElement("div");
    frame.className = "artifactPanel";
    doc.body.append(frame);
    frame.append(bar, surface);
    setHeader(bar);
    const shortcut = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel.current?.();
      if (!event.defaultPrevented && (event.metaKey || event.ctrlKey) && event.key === "\\") {
        event.preventDefault();
        dock.dockBack(tabId);
      }
    };
    child.addEventListener("keydown", shortcut);
    return () => {
      stop();
      cancel.current?.();
      child.removeEventListener("keydown", shortcut);
      slot.append(surface);
      void dock.bridge.panelWindow(tabId, "release");
    };
  }, [detached, tabId, surface, dock.bridge]);
  useLayoutEffect(() => {
    if (header) header.ownerDocument.title = label + " — Martyn";
  }, [header, label]);

  // Electron can deliver the release to the child document instead of the
  // original button, especially when the cursor finishes in a different window.
  function beginReturn(e: ReactPointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 || !e.isPrimary || cancel.current) return;
    const { currentTarget: button, pointerId, screenX, screenY } = e;
    const child = button.ownerDocument.defaultView!;
    button.setPointerCapture(pointerId);
    const moved = (p: PointerEvent) => Math.hypot(p.screenX - screenX, p.screenY - screenY) > 5;
    function move(p: PointerEvent) {
      if (p.pointerId === pointerId && moved(p)) preview({ x: p.screenX, y: p.screenY });
    }
    function finish(p: PointerEvent) {
      if (p.pointerId !== pointerId) return;
      const target = p.type === "pointerup" && moved(p) ? preview({ x: p.screenX, y: p.screenY }) : undefined;
      clear();
      if (target) dock.dockBack(tabId, target);
    }
    function clear() {
      cancel.current = undefined;
      child.removeEventListener("pointermove", move, true);
      child.removeEventListener("pointerup", finish, true);
      child.removeEventListener("pointercancel", finish, true);
      child.removeEventListener("blur", clear);
      if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
      preview();
    }
    cancel.current = clear;
    child.addEventListener("pointermove", move, true);
    child.addEventListener("pointerup", finish, true);
    child.addEventListener("pointercancel", finish, true);
    child.addEventListener("blur", clear);
  }

  const focus = () => { if (rect) dock.select(tabId); };
  return <>
    <div className="panelSlot" ref={holder} hidden={!rect} inert={!rect} style={rect}
      role="tabpanel" id={id + "-" + tabId} aria-labelledby={detached ? undefined : id + "-tab-" + tabId}
      onPointerDownCapture={focus} onFocusCapture={focus}>
      {createPortal(children, surface)}
    </div>
    {detached && header && createPortal(<>
      <button className="windowTab" title="Drag to the main window to dock"
        onPointerDown={beginReturn}
        onDoubleClick={() => dock.dockBack(tabId)}>
        <GripVertical/>{icon}<span>{label}</span>
      </button>
      <div className="spacer"/>
      <button className="icon" title="Move to main window" onClick={() => dock.dockBack(tabId)}><ArrowDownLeft/></button>
    </>, header)}
  </>;
}
