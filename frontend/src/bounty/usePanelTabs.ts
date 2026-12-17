import { useLayoutEffect, useState } from "react";
import { forgetTab } from "./TabState";
import { closeTerminal } from "./terminal/sessions";
import type { NullwrightBridge } from "../../../source/shared/nullwright";
import type { ViewerBounds } from "../../../source/shared/viewer";
import { panelKinds, emptyGroup, groups, insertTab, type Floating, modify, relocate, removeTab, setGroup, type Destination, type Panel, type Pane, type Tab } from "./panelLayout";

export type { Panel } from "./panelLayout";
type Layout = { root: Pane; floating: Floating[]; focused: string; hidden: boolean; expanded: boolean; width?: number | null };
const prefix = "nullwright:panels:v1:";
const blank = (): Layout => ({ root: emptyGroup(), floating: [], focused: "main", hidden: false, expanded: false });
const kinds = new Set(panelKinds);

function readLayout(owner: string): Layout {
  const raw = owner && localStorage.getItem(prefix + owner);
  if (!raw) return blank();
  const saved = JSON.parse(raw) as Layout & { tabs?: Tab[]; selected?: string };
  // Upgrade the original flat strip without changing its tab IDs or IndexedDB data.
  const root = Array.isArray(saved.tabs)
    ? { id: "main", active: saved.selected ?? "", tabs: saved.tabs } : saved.root;
  const seen = new Set<string>();
  function unique(id: string) {
    if (!id || typeof id !== "string" || seen.has(id)) throw new Error("Invalid panel ID");
    seen.add(id);
  }
  function check(pane: Pane) {
    unique(pane.id);
    if ("tabs" in pane) {
      if (!Array.isArray(pane.tabs) || (!pane.tabs.length && pane !== root) ||
        (pane.tabs.length && !pane.tabs.some(t => t.id === pane.active))) throw new Error("Invalid active tab");
      for (const tab of pane.tabs) {
        unique(tab.id);
        if (!kinds.has(tab.kind)) throw new Error("Unknown panel tab");
      }
    } else {
      if (!["x", "y"].includes(pane.axis) || !Number.isFinite(pane.ratio) || pane.ratio <= 0 || pane.ratio >= 1)
        throw new Error("Invalid split");
      check(pane.first); check(pane.second);
    }
  }
  check(root);
  const floating = saved.floating ?? [];
  for (const { tab } of floating) {
    unique(tab.id);
    if (!kinds.has(tab.kind)) throw new Error("Unknown window tab");
  }
  const focused = groups(root).find(g => g.id === saved.focused)?.id ?? groups(root)[0].id;
  return { root, floating, focused, hidden: !!saved.hidden, expanded: !!saved.expanded, width: saved.width };
}

export async function forgetThreadPanels(owner: string) {
  const layout = readLayout(owner);
  const tabs = [...groups(layout.root).flatMap(g => g.tabs), ...layout.floating.map(f => f.tab)];
  await Promise.all(tabs.map(tab => forgetTab(tab.id)));
  localStorage.removeItem(prefix + owner);
}

function load(owner: string) {
  try { return { owner, layout: readLayout(owner), issue: "" }; }
  catch { return { owner, layout: blank(), issue: "Could not open saved tabs for this conversation." }; }
}

export function usePanelTabs(owner: string, bridge: NullwrightBridge) {
  const [session, setSession] = useState(() => load(owner));
  if (owner !== session.owner) setSession(load(owner));
  const { layout, issue } = session;
  const leaves = groups(layout.root);
  const docked = leaves.flatMap(group => group.tabs);
  const tabs = [...docked, ...layout.floating.map(f => f.tab)];
  const selected = leaves.find(group => group.id === layout.focused)!.active;
  const active = layout.hidden ? undefined : tabs.find(t => t.id === selected);
  const visible = new Set(layout.hidden ? [] : leaves.map(g => g.active));
  for (const { tab } of layout.floating) visible.add(tab.id);
  function fail() {
    setSession(s => s.owner !== owner ? s : { ...s, issue: "Could not save panel changes on this device." });
  }
  useLayoutEffect(() => {
    if (!owner || issue) return;
    try {
      if (selected || layout.floating.length || layout.width !== undefined) localStorage.setItem(prefix + owner, JSON.stringify(layout));
      else localStorage.removeItem(prefix + owner);
    } catch { fail(); }
  }, [owner, layout, issue, selected]);

  function update(change: (old: Layout) => Layout) {
    setSession(s => s.owner === owner ? { ...s, layout: change(s.layout) } : s);
  }
  function patch(changes: Partial<Pick<Layout, "hidden" | "expanded" | "width">>) {
    update(old => ({ ...old, ...changes }));
  }
  function edit(id: string, changes: Partial<Tab>) {
    const group = leaves.find(g => g.tabs.some(t => t.id === id));
    if (!group) {
      update(old => ({ ...old, floating: old.floating.map(f => f.tab.id === id
        ? { ...f, tab: { ...f.tab, ...changes } } : f) }));
      return;
    }
    update(old => ({ ...old, root: setGroup(old.root, group.id, g =>
      ({ ...g, tabs: g.tabs.map(tab => tab.id === id ? { ...tab, ...changes } : tab) })) }));
  }
  function select(id: string) {
    const group = leaves.find(g => g.tabs.some(t => t.id === id));
    if (!group) { void bridge.panelWindow(id, "focus"); return; }
    if (active?.id === id) return;
    update(old => ({ ...old, hidden: false, focused: group.id,
      root: setGroup(old.root, group.id, g => ({ ...g, active: id })) }));
  }
  function add(panel: Panel, group = layout.focused) {
    const id = crypto.randomUUID();
    const number = tabs.reduce((n, t) => t.kind === panel.kind ? Math.max(n, t.number) : n, 0) + 1;
    update(old => ({ ...old, focused: group, hidden: false, root: setGroup(old.root, group, g =>
      ({ ...g, tabs: [...g.tabs, { ...panel, id, number }], active: id })) }));
    return id;
  }
  function replaceLauncher(id: string, panel: Panel & Pick<Tab, "title">) {
    if (!tabs.some(t => t.id === id && t.kind === "new")) return;
    const number = tabs.reduce((n, tab) => tab.kind === panel.kind ? Math.max(n, tab.number) : n, 0) + 1;
    edit(id, { ...panel, number });
  }
  function view(panel: Panel & Pick<Tab, "title">) {
    const matches = (t: Tab) => t.kind === panel.kind && (panel.turnId || panel.kind === "reports"
      ? t.turnId === panel.turnId : true);
    const existing = tabs.find(t => t.id === selected && matches(t)) ?? tabs.find(t => visible.has(t.id) && matches(t)) ?? tabs.findLast(matches);
    if (!existing || panel.url) return add(panel);
    select(existing.id);
    return existing.id;
  }
  function remove(old: Layout, id: string) {
    const root = removeTab(old.root, id);
    const remaining = groups(root);
    const floating = old.floating.filter(f => f.tab.id !== id);
    if (!remaining[0].tabs.length) return { ...blank(), floating, width: old.width };
    const focused = remaining.find(g => g.id === old.focused) ?? remaining[0];
    return { ...old, root, floating, focused: focused.id };
  }
  function close(id: string) {
    update(old => remove(old, id));
    closeTerminal(id);
    void forgetTab(id).catch(fail);
  }
  function detach(id: string, bounds: ViewerBounds) {
    update(old => {
      const group = groups(old.root).find(g => g.tabs.some(t => t.id === id));
      if (!group) return old;
      const index = group.tabs.findIndex(t => t.id === id);
      const tab = { ...group.tabs[index], bounds };
      return { ...remove(old, id), floating: [...old.floating, { tab, home: group.id, index }] };
    });
  }
  function dockBack(id: string, target?: Destination) {
    const newId = crypto.randomUUID();
    update(old => {
      const entry = old.floating.find(f => f.tab.id === id);
      if (!entry) return old;
      const remaining = groups(old.root);
      const home = remaining.find(g => g.id === entry.home);
      const dest = target && remaining.some(g => g.id === target.group) ? target :
        home ? { group: home.id, index: entry.index } : { group: old.focused };
      const root = insertTab(old.root, entry.tab, dest, newId);
      const focused = groups(root).find(g => g.active === id)!.id;
      return { ...old, root, focused, hidden: false, floating: old.floating.filter(f => f !== entry) };
    });
  }
  // The native close button docks a window. Nothing is forgotten on app exit.
  useLayoutEffect(() => bridge.onPanelChanged(({ id, bounds }) => {
    if (!bounds) { dockBack(id); return; }
    update(old => {
      const entry = old.floating.find(f => f.tab.id === id);
      if (!entry) return old;
      const next = { ...entry, tab: { ...entry.tab, bounds } };
      return { ...old, floating: old.floating.map(f => f === entry ? next : f) };
    });
  }), [bridge, owner]);
  function move(id: string, target: Destination) {
    const newId = crypto.randomUUID();
    update(old => {
      const root = relocate(old.root, id, target, newId);
      if (root === old.root) return old;
      return { ...old, root, focused: target.edge ? newId : target.group };
    });
  }
  function resizeSplit(id: string, ratio: number) {
    update(old => ({ ...old, root: modify(old.root, id, p => "axis" in p ? { ...p, ratio } : p) }));
  }
  function merge(id: string) {
    update(old => ({ ...old, focused: "main", root: { id: "main", active: id, tabs: docked } }));
  }
  return { ...layout, bridge, detach, dockBack, docked, tabs, selected, active, visible, issue, patch, edit, add, replaceLauncher, view, select, close, move, resizeSplit, merge };
}
