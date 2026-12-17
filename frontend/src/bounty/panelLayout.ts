import type { ViewerBounds } from "../../../source/shared/viewer";
export const panelKinds = ["new", "sideChat", "changes", "page", "file", "reports", "browser", "pdf", "artifact", "tasks", "activity", "findings", "terminal"] as const;
export type Panel = { kind: typeof panelKinds[number]; url?: string; turnId?: string };
export type Tab = Panel & { id: string; number: number; title?: string; bounds?: ViewerBounds };
export type Floating = { tab: Tab; home: string; index: number };
export type Group = { id: string; tabs: Tab[]; active: string };
export type Split = { id: string; axis: "x" | "y"; ratio: number; first: Pane; second: Pane };
export type Pane = Group | Split;
export type Edge = "left" | "right" | "top" | "bottom";
export type Destination = { group: string; edge?: Edge; index?: number };

export const emptyGroup = (): Group => ({ id: "main", active: "", tabs: [] });

export function groups(root: Pane): Group[] {
  return "tabs" in root ? [root] : [...groups(root.first), ...groups(root.second)];
}

export function modify(root: Pane, id: string, fn: (pane: Pane) => Pane): Pane {
  if (root.id === id) return fn(root);
  if ("tabs" in root) return root;
  const first = modify(root.first, id, fn), second = modify(root.second, id, fn);
  return first === root.first && second === root.second ? root : { ...root, first, second };
}

export function setGroup(root: Pane, id: string, fn: (group: Group) => Pane) {
  return modify(root, id, pane => "tabs" in pane ? fn(pane) : pane);
}

// Removing the final tab promotes its sibling subtree, preserving all inner ratios.
export function removeTab(root: Pane, id: string): Pane {
  if ("tabs" in root) {
    const index = root.tabs.findIndex(tab => tab.id === id);
    if (index < 0) return root;
    const tabs = root.tabs.filter(t => t.id !== id);
    const active = id === root.active ? (tabs[index] ?? tabs[index - 1])?.id ?? "" : root.active;
    return { ...root, tabs, active };
  }
  const first = removeTab(root.first, id), second = removeTab(root.second, id);
  if ("tabs" in first && !first.tabs.length) return second;
  if ("tabs" in second && !second.tabs.length) return first;
  return first === root.first && second === root.second ? root : { ...root, first, second };
}

export function relocate(root: Pane, id: string, target: Destination, newId: string): Pane {
  const leaves = groups(root);
  const source = leaves.find(g => g.tabs.some(t => t.id === id));
  const destination = leaves.find(g => g.id === target.group);
  if (!source || !destination) return root;
  const tab = source.tabs.find(t => t.id === id)!;
  const { edge, index } = target;
  if (source === destination && !edge) {
    if (index === undefined) return root;
    const tabs = source.tabs.filter(t => t.id !== id);
    tabs.splice(index, 0, tab);
    return setGroup(root, source.id, g => ({ ...g, tabs }));
  }
  if (source === destination && source.tabs.length === 1) return root;
  return insertTab(removeTab(root, id), tab, target, newId);
}

export function insertTab(root: Pane, tab: Tab, {group: groupId, edge, index}: Destination, newId: string): Pane {
  const { id } = tab;
  return setGroup(root, groupId, group => {
    if (!edge || !group.tabs.length) {
      const tabs = [...group.tabs];
      tabs.splice(index ?? tabs.length, 0, tab);
      return { ...group, tabs, active: id };
    }
    const added = { id: newId, active: id, tabs: [tab] };
    const before = edge === "left" || edge === "top";
    return {
      id: "split-" + newId, axis: edge === "left" || edge === "right" ? "x" : "y", ratio: .5,
      first: before ? added : group, second: before ? group : added,
    };
  });
}

export type Rect = { left: number; top: number; width: number; height: number };
export type Gutter = {
  split: Split; rect: Rect; span: number; start: number; low: number; high: number;
};
export const stripHeight = 45;
const gap = 8;
export function minimum(pane: Pane): { width: number; height: number } {
  if ("tabs" in pane) return { width: 218, height: 178 };
  const a = minimum(pane.first), b = minimum(pane.second);
  return pane.axis === "x"
    ? { width: a.width + b.width + gap, height: Math.max(a.height, b.height) }
    : { width: Math.max(a.width, b.width), height: a.height + b.height + gap };
}

// Project the split tree onto a flat surface. Moving a tab never reparents its
// React subtree, which would destroy native views, drafts and reading positions.
export function arrange(root: Pane, width: number, height: number) {
  const leaves: { group: Group; rect: Rect }[] = [], gutters: Gutter[] = [];
  function visit(pane: Pane, box: Rect) {
    if ("tabs" in pane) { leaves.push({ group: pane, rect: box }); return; }
    const columns = pane.axis === "x";
    const size = columns ? "width" : "height";
    const pos = columns ? "left" : "top";
    const span = Math.max(1, box[size] - gap);
    const a = minimum(pane.first)[size], b = minimum(pane.second)[size];
    // Preserve the saved ratio when the window temporarily gets too small.
    const scale = Math.min(1, span / (a + b));
    const low = Math.round(a * scale), high = scale < 1 ? low : span - b;
    const start = Math.max(low, Math.min(high, Math.round(span * pane.ratio)));
    const rect = { ...box, [pos]: box[pos] + start, [size]: gap };
    gutters.push({ split: pane, rect, span, start, low, high });
    visit(pane.first, { ...box, [size]: start });
    visit(pane.second, { ...box, [pos]: rect[pos] + gap, [size]: span - start });
  }
  visit(root, { left: 0, top: 0, width, height });
  return { leaves, gutters };
}
