import type { linkIndex } from "./links";
import type { Note } from "./store";

export type Index = ReturnType<typeof linkIndex>;
export const filters = { query: "", kind: "All", tags: false, attachments: false, existing: false, orphans: true };
export const forces = { center: .15, repel: 10, link: 1, distance: 250 };
export const display = { arrows: false, fade: 0, size: 1, thickness: 1 };
export type Group = { query: string; color: string };

export function matches(n: Note, query: string) {
  const term = query.trim().toLowerCase();
  if (!term) return true;
  const path = (n.file?.path ?? n.title).toLowerCase();
  if (term.startsWith("path:")) return path.includes(term.slice(5).trim());
  if (term.startsWith("file:")) return n.title.toLowerCase().includes(term.slice(5).trim());
  if (term.startsWith("tag:")) return n.text.toLowerCase().includes("#" + term.slice(4).trim().replace(/^#/, ""));
  return n.title.toLowerCase().includes(term) || path.includes(term) || n.text.toLowerCase().includes(term);
}

// Virtual vertices stay separate from stored pages, including unresolved wiki links.
type Kind = "note" | "tag" | "attachment" | "missing";
export type Point = {
  id: string; label: string; note: Note; kind: Kind; adjacent: Set<string>; incoming: number;
  x: number; y: number; dx: number; dy: number; order: number;
};
const limit = 500;
export function layout(notes: Note[], links: Index, filter: typeof filters, force: typeof forces) {
  const active = notes.filter(n => (filter.kind === "All" || filter.kind === n.kind) && matches(n, filter.query));
  let limited = active.length > limit;
  const index = new Map<string, Point>();
  const edges: { from: Point; to: Point; both: boolean }[] = [];
  function add(id: string, label: string, kind: Kind, note: Note) {
    const point = { id, label, kind, note, adjacent: new Set<string>(), incoming: 0,
      x: 0, y: 0, dx: 0, dy: 0, order: 0 };
    index.set(id, point);
    return point;
  }
  for (const n of active.slice(0, limit)) add(n.id, n.title, "note", n);
  const pairs = new Map<string, typeof edges[number]>();
  function connect(from: Point, to: Point) {
    const reverse = pairs.get(to.id + "\0" + from.id);
    if (reverse) reverse.both = true;
    else if (!from.adjacent.has(to.id)) {
      const edge = { from, to, both: false };
      pairs.set(from.id + "\0" + to.id, edge);
      edges.push(edge);
    } else return;
    from.adjacent.add(to.id);
    to.adjacent.add(from.id);
    to.incoming++;
  }
  for (const n of active.slice(0, limit)) {
    const from = index.get(n.id)!;
    const entry = links.get(n.id)!;
    for (const dest of entry.outgoing) {
      const to = index.get(dest.id);
      if (to) connect(from, to);
    }
    function extra(kind: Kind, label: string) {
      const id = kind + ":" + label.toLowerCase();
      const existing = index.get(id);
      if (!existing && index.size >= limit) { limited = true; return; }
      connect(from, existing ?? add(id, label, kind, n));
    }
    if (!filter.existing) for (const name of entry.missing) extra("missing", name);
    if (filter.tags) {
      for (const m of n.text.matchAll(/(?:^|\s)(#[\p{L}\p{N}_/-]+)/gu)) extra("tag", m[1]);
    }
    if (filter.attachments) {
      for (const m of n.text.matchAll(/(?:\[\[|\]\(<?)(?![a-z]+:|\/\/)([^|\]\n)<>#]{1,512}\.(?:png|jpe?g|svg|webp|gif|pdf|mp[34]|wav))(?=[|#\]>)])/gi)) extra("attachment", m[1]);
    }
  }
  const points = [...index.values()].filter(p => filter.orphans || p.adjacent.size > 0);
  points.sort((a, b) => a.note.updated - b.note.updated);
  points.forEach((p, i) => {
    p.order = i;
    // Start small graphs on a ring so a central node doesn't hide a through-link.
    const ring = points.length <= 10;
    const radius = ring ? 110 : 52 * Math.sqrt(i);
    const angle = ring ? (i * 2 * Math.PI / points.length) - Math.PI / 5 : i * 2.4;
    p.x = radius * Math.cos(angle);
    p.y = radius * Math.sin(angle);
  });
  // Settle once per filter or force change, keeping both axes on the same scale.
  const rounds = points.length > 160 ? 24 : 65;
  for (let step = 0; step < rounds; step++) {
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      for (let j = i + 1; j < points.length; j++) {
        const q = points[j], x = q.x - p.x, y = q.y - p.y;
        const repel = 72 * force.repel / Math.max(x * x + y * y, 25);
        p.dx -= x * repel; p.dy -= y * repel;
        q.dx += x * repel; q.dy += y * repel;
      }
    }
    for (const { from: p, to: q } of edges) {
      const x = q.x - p.x, y = q.y - p.y;
      const spring = .075 * force.link * (1 - force.distance / Math.max(Math.hypot(x, y), 1));
      p.dx += x * spring; p.dy += y * spring;
      q.dx -= x * spring; q.dy -= y * spring;
    }
    for (const p of points) {
      const factor = (1 - step / rounds) * Math.min(.75, 42 / Math.max(1, Math.hypot(p.dx, p.dy)));
      p.x += (p.dx - p.x * force.center * .24) * factor;
      p.y += (p.dy - p.y * force.center * .24) * factor;
      p.dx = p.dy = 0;
    }
  }
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const left = Math.min(...xs), top = Math.min(...ys);
  const width = points.length ? Math.max(...xs) - left : 0;
  const height = points.length ? Math.max(...ys) - top : 0;
  for (const p of points) { p.x -= left + width / 2; p.y -= top + height / 2; }
  return { points, edges, index, width, height, limited };
}
