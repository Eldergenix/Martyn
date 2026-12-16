import type { ArtexGraph, ArtexGraphNode } from "../../../../source/shared/artex";

export type Placed = { node: ArtexGraphNode; x: number; y: number; dx: number; dy: number; adjacent: Set<string>; degree: number };
export type Layout = { points: Placed[]; edges: { from: Placed; to: Placed; rel?: string | undefined }[]; index: Map<string, Placed>; width: number; height: number };

/** Most nodes drawn at once. Larger graphs are cut to the best-connected part. */
export const drawLimit = 700;

// Categorical slots of the validated chart palette, assigned in fixed order by
// kind (never cycled). Light and dark steps come from the same ramps.
const slots = [
  ["#257de0", "#338ced"], ["#f47230", "#e76624"], ["#00b894", "#00a888"], ["#f2a600", "#d28e05"],
  ["#ee7fac", "#e24d8b"], ["#008a17", "#0aac23"], ["#6a4ce2", "#9887ef"], ["#ec4647", "#eb6263"],
] as const;
export function kindColor(kinds: readonly string[], kind: string) {
  const i = kinds.indexOf(kind);
  if (i < 0 || i >= slots.length) return "var(--ax-other)";
  return "light-dark(" + slots[i]![0] + ", " + slots[i]![1] + ")";
}

const acronyms: Record<string, string> = { ip: "IP", api: "API", web_api: "Web API" };
export const kindLabel = (kind: string) => acronyms[kind] ?? kind.replace(/_/g, " ").replace(/^\w/, c => c.toUpperCase());

/** Keep the nodes with the most links when a graph is too large to draw. */
export function trim(graph: ArtexGraph, keep: (n: ArtexGraphNode) => boolean, limit = drawLimit): ArtexGraph & { hidden: number } {
  const shown = graph.nodes.filter(keep);
  let nodes = shown;
  if (shown.length > limit) {
    const degree = new Map<string, number>();
    for (const e of graph.edges) {
      degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
      degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
    }
    nodes = [...shown].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0)).slice(0, limit);
  }
  const ids = new Set(nodes.map(n => n.id));
  return { nodes, edges: graph.edges.filter(e => ids.has(e.from) && ids.has(e.to)), truncated: graph.truncated, hidden: shown.length - nodes.length };
}

/** Force layout seeded on rings by link distance from the best-connected node
 * of each component, so trees open outward instead of starting tangled. */
export function layout(graph: ArtexGraph): Layout {
  const index = new Map<string, Placed>();
  for (const node of graph.nodes) index.set(node.id, { node, x: 0, y: 0, dx: 0, dy: 0, adjacent: new Set(), degree: 0 });
  const edges: Layout["edges"] = [];
  const pairs = new Set<string>();
  for (const e of graph.edges) {
    const from = index.get(e.from), to = index.get(e.to);
    if (!from || !to || from === to) continue;
    const key = from.node.id < to.node.id ? from.node.id + "\0" + to.node.id : to.node.id + "\0" + from.node.id;
    if (pairs.has(key)) continue;
    pairs.add(key);
    edges.push({ from, to, rel: e.rel });
    from.adjacent.add(to.node.id); to.adjacent.add(from.node.id);
    from.degree++; to.degree++;
  }
  const points = [...index.values()];
  // Seed: breadth-first rings per component, components side by side.
  const placed = new Set<string>();
  let offset = 0;
  const loose: Placed[] = [];
  for (const root of [...points].sort((a, b) => b.degree - a.degree)) {
    if (placed.has(root.node.id)) continue;
    // Unlinked nodes get a compact grid below instead of a slot each.
    if (!root.degree) { loose.push(root); continue; }
    const rings: Placed[][] = [];
    let frontier = [root];
    placed.add(root.node.id);
    while (frontier.length) {
      rings.push(frontier);
      const next: Placed[] = [];
      for (const p of frontier) for (const id of p.adjacent) {
        if (placed.has(id)) continue;
        placed.add(id); next.push(index.get(id)!);
      }
      frontier = next;
    }
    const span = rings.length * 90;
    rings.forEach((ring, depth) => ring.forEach((p, i) => {
      const angle = (i / ring.length) * 2 * Math.PI + depth * .6;
      p.x = offset + span + depth * 90 * Math.cos(angle);
      p.y = depth * 90 * Math.sin(angle);
    }));
    offset += span * 2 + 60;
  }
  if (loose.length) {
    const columns = Math.ceil(Math.sqrt(loose.length * 2));
    const left = Math.max(0, offset - 60) / 2 - (columns - 1) * 30;
    const top = points.reduce((max, p) => p.degree ? Math.max(max, p.y) : max, 0) + 120;
    loose.forEach((p, i) => { p.x = left + (i % columns) * 60; p.y = top + Math.floor(i / columns) * 60; });
  }
  const rounds = points.length > 400 ? 16 : points.length > 120 ? 36 : 70;
  const distance = 70;
  for (let step = 0; step < rounds; step++) {
    for (let i = 0; i < points.length; i++) {
      const p = points[i]!;
      for (let j = i + 1; j < points.length; j++) {
        const q = points[j]!, x = q.x - p.x, y = q.y - p.y;
        const repel = 900 / Math.max(x * x + y * y, 25);
        p.dx -= x * repel; p.dy -= y * repel;
        q.dx += x * repel; q.dy += y * repel;
      }
    }
    for (const { from: p, to: q } of edges) {
      const x = q.x - p.x, y = q.y - p.y;
      const spring = .08 * (1 - distance / Math.max(Math.hypot(x, y), 1));
      p.dx += x * spring; p.dy += y * spring;
      q.dx -= x * spring; q.dy -= y * spring;
    }
    const cx = points.reduce((s, p) => s + p.x, 0) / (points.length || 1);
    const cy = points.reduce((s, p) => s + p.y, 0) / (points.length || 1);
    for (const p of points) {
      const factor = (1 - step / rounds) * Math.min(.8, 40 / Math.max(1, Math.hypot(p.dx, p.dy)));
      p.x += (p.dx - (p.x - cx) * .02) * factor;
      p.y += (p.dy - (p.y - cy) * .02) * factor;
      p.dx = p.dy = 0;
    }
  }
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const left = points.length ? Math.min(...xs) : 0, top = points.length ? Math.min(...ys) : 0;
  const width = points.length ? Math.max(...xs) - left : 0, height = points.length ? Math.max(...ys) - top : 0;
  for (const p of points) { p.x -= left + width / 2; p.y -= top + height / 2; }
  return { points, edges, index, width, height };
}
