import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Maximize, Minus, Play, Plus, RotateCcw, Settings, Square, X } from "lucide-react";
import { display, filters, forces, layout, matches, type Group, type Index, type Point } from "./layout";
import { provenance, type Note } from "./store";
import "./graph.css";

const initial = { zoom: 1, x: 0, y: 0 };
type Props = { notes: Note[]; links: Index; open: (n: Note) => void; create: (name: string) => void };
type Position = { x: number; y: number };
type Drag = { start: Position; origin: Position; point?: Point; moved: boolean };
const colors = ["#e96363", "#e0ac00", "#44cf6e", "#4e92ee", "#a78bfa"];
const toggle = (label: string, checked: boolean, set: (next: boolean) => void) =>
  <label>{label}<input type="checkbox" role="switch" checked={checked} onChange={e => set(e.target.checked)}/></label>;
const slider = (label: string, value: number, min: number, max: number, step: number, set: (next: number) => void) =>
  <label>{label}<input type="range" min={min} max={max} step={step} value={value} title={String(value)}
    onChange={e => set(e.target.valueAsNumber)}/></label>;

export function Graph({ notes, links, open, create }: Props) {
  const [filter, setFilter] = useState(filters);
  const [force, setForce] = useState(forces);
  const [style, setStyle] = useState(display);
  const [groups, setGroups] = useState<Group[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [frame, setFrame] = useState<number>();
  const [view, setView] = useState(initial);
  const [moved, setMoved] = useState(new Map<string, Position>());
  const [hover, setHover] = useState("");
  const [size, setSize] = useState({ w: 0, h: 0 });
  const canvas = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const { points, edges, index, width, height, limited } = useMemo(() => layout(notes, links, filter, force), [notes, links, filter, force]);
  const accents = useMemo(() => new Map(points.map(p => [p.id,
    groups.find(g => g.query.trim() && matches(p.note, g.query))?.color])), [points, groups]);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSize({ w: entry.contentRect.width, h: entry.contentRect.height }));
    observer.observe(canvas.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setView(initial); setHover(""); setMoved(new Map()); setFrame(undefined);
  }, [points]);
  const playing = frame !== undefined;
  useEffect(() => {
    if (!playing) return;
    const start = performance.now();
    const id = window.setInterval(() => {
      const next = 1 + Math.floor((performance.now() - start) * Math.max(points.length / 12000, .002));
      setFrame(next >= points.length ? undefined : next);
    }, 40);
    return () => window.clearInterval(id);
  }, [playing, points]);
  const scale = view.zoom * Math.max(.04, Math.min(.8, (size.w - 150) / (width || 1), (size.h - 94) / (height || 1)));
  const visible = (p: Point) => frame === undefined || p.order < frame;
  const focused = index.get(hover);
  function zoom(factor: number, x = 0, y = 0) {
    setView(v => {
      const zoom = Math.max(.15, Math.min(16, v.zoom * factor));
      return { zoom, x: x + (v.x - x) * zoom / v.zoom, y: y + (v.y - y) * zoom / v.zoom };
    });
  }
  function activate(p: Point) {
    if (p.kind === "missing") create(p.label);
    else if (p.kind === "tag") { setFilter({ ...filter, query: "tag:" + p.label }); setExpanded(true); }
    else open(p.note);
  }
  const radius = (p: Point) => style.size * Math.min(19, 5 + Math.sqrt(p.incoming) * 2.3) * Math.sqrt(scale);
  const pos = (p: Point) => {
    const { x, y } = moved.get(p.id) ?? p;
    return { x: x * scale, y: y * scale };
  };
  const fit = () => { setView(initial); setMoved(new Map()); };
  function reset() {
    setStyle(display); setForce(forces); setFilter(filters); setGroups([]); setFrame(undefined); fit();
  }
  return <div className="v-graph">
    <svg ref={canvas} className="v-map" tabIndex={0} aria-label="Vault graph" role="group"
      onKeyDown={e => {
        const step = e.shiftKey ? 90 : 30;
        if (e.key === "+" || e.key === "=") zoom(1.25);
        else if (e.key === "-") zoom(.8);
        else if (e.key === "0") fit();
        else if (e.key === "Escape") { setExpanded(false); setHover(""); }
        else if (e.key.startsWith("Arrow")) setView(v => ({ ...v,
          x: v.x + (e.key === "ArrowLeft" ? step : e.key === "ArrowRight" ? -step : 0),
          y: v.y + (e.key === "ArrowUp" ? step : e.key === "ArrowDown" ? -step : 0) }));
        else return;
        e.preventDefault();
      }}
      onWheel={e => {
        const rect = e.currentTarget.getBoundingClientRect();
        zoom(Math.exp(-e.deltaY * .002), e.clientX - rect.left - size.w / 2, e.clientY - rect.top - size.h / 2);
      }}
      onDoubleClick={fit}
      onPointerDown={e => {
        if (e.button !== 0) return;
        const point = index.get((e.target as Element).closest("g[data-id]")?.getAttribute("data-id") ?? "");
        drag.current = { start: { x: e.clientX, y: e.clientY }, origin: point ? pos(point) : view, point, moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.start.x, dy = e.clientY - d.start.y;
        if (!d.moved && Math.hypot(dx, dy) < 4) return;
        d.moved = true;
        const x = d.origin.x + dx, y = d.origin.y + dy;
        if (d.point) setMoved(new Map(moved).set(d.point.id, { x: x / scale, y: y / scale }));
        else setView({ ...view, x, y });
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (d?.point && !d.moved) activate(d.point);
      }}
      onLostPointerCapture={() => { drag.current = null; }}>
      <defs>
        <marker id="v-tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 L8 4 L0 8 L2 4Z" fill="context-stroke"/>
        </marker>
      </defs>
      <g transform={"translate(" + (size.w / 2 + view.x) + " " + (size.h / 2 + view.y) + ")"}>
        <g strokeWidth={style.thickness} pointerEvents="none">
          {edges.map(({ from, to, both }) => {
            if (!visible(from) || !visible(to)) return null;
            const a = pos(from), b = pos(to), angle = Math.atan2(b.y - a.y, b.x - a.x);
            const dx = Math.cos(angle), dy = Math.sin(angle);
            const active = focused === from || focused === to;
            return <line key={JSON.stringify([from.id, to.id])}
              x1={a.x + radius(from) * dx} y1={a.y + radius(from) * dy}
              x2={b.x - radius(to) * dx} y2={b.y - radius(to) * dy}
              stroke={active ? "var(--v-accent)" : "var(--v-edge)"} opacity={focused && !active ? .16 : 1}
              markerStart={style.arrows && both ? "url(#v-tip)" : undefined}
              markerEnd={style.arrows ? "url(#v-tip)" : undefined}/>;
          })}
        </g>
        {points.map(p => {
          if (!visible(p)) return null;
          const active = focused === p, neighbor = p.adjacent.has(hover);
          const { x, y } = pos(p), r = radius(p);
          const opacity = active || neighbor ? 1 : Math.max(0, Math.min(1, 3 * scale - .55 - style.fade));
          return <g className="v-node" key={p.id} data-id={p.id} transform={"translate(" + x + " " + y + ")"}
            role="button" aria-label={p.label} tabIndex={0} opacity={focused && !active && !neighbor ? .18 : 1}
            onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(p); } }}
            onFocus={() => setHover(p.id)} onBlur={() => setHover("")}
            onPointerEnter={() => setHover(p.id)} onPointerLeave={() => setHover("")}>
            <title>{p.kind === "note" ? provenance(p.note) : p.label}</title>
            <circle r={Math.max(11, r)} fill="transparent"/>
            <circle r={r} fill={active ? "var(--v-accent)" : accents.get(p.id) ?? "var(--v-" + p.kind + ")"}/>
            {opacity > 0 && <text textAnchor="middle" y={r + 16} opacity={opacity}>{p.label}</text>}
          </g>;
        })}
      </g>
    </svg>
    {!points.length && <p className="v-nothing">No matching notes</p>}
    {limited && <small className="v-limit">Showing up to 500 nodes. Filter to narrow the graph.</small>}
    <div className="v-settings" data-expanded={expanded} onKeyDown={e => { if (e.key === "Escape") setExpanded(false); }}>
      <div className="v-tools">
        {expanded && <>
          <button title="Reset settings" onClick={reset}><RotateCcw/></button>
          <button title="Zoom out" onClick={() => zoom(.8)}><Minus/></button>
          <button title="Fit graph" onClick={fit}><Maximize/></button>
          <button title="Zoom in" onClick={() => zoom(1.25)}><Plus/></button>
          <span className="spacer"/>
        </>}
        <button title={playing ? "Stop animation" : "Animate"} disabled={!points.length} onClick={() => setFrame(playing ? undefined : 1)}>
          {playing ? <Square/> : <Play/>}
        </button>
        <button aria-expanded={expanded} title={expanded ? "Close graph settings" : "Graph settings"}
          onClick={() => setExpanded(!expanded)}>{expanded ? <X/> : <Settings/>}</button>
      </div>
      {expanded && <>
        <details open><summary><ChevronDown/>Filters</summary>
          <input type="search" aria-label="Search files" placeholder="Search files…" value={filter.query}
            onChange={e => setFilter({ ...filter, query: e.target.value })}/>
          <label>Notes<select value={filter.kind} onChange={e => setFilter({ ...filter, kind: e.target.value })}>
            {["All", "Source", "Wiki", "Output"].map(k => <option key={k}>{k}</option>)}
          </select></label>
          {toggle("Tags", filter.tags, tags => setFilter({ ...filter, tags }))}
          {toggle("Attachments", filter.attachments, attachments => setFilter({ ...filter, attachments }))}
          {toggle("Existing files only", filter.existing, existing => setFilter({ ...filter, existing }))}
          {toggle("Orphans", filter.orphans, orphans => setFilter({ ...filter, orphans }))}
        </details>
        <details><summary><ChevronDown/>Groups</summary>
          {groups.map((g, i) => <div className="v-group" key={i}>
            <input type="color" aria-label={"Group color " + (i+1)} value={g.color}
              onChange={e => setGroups(groups.with(i, { ...g, color: e.target.value }))}/>
            <input type="search" aria-label={"Group search " + (i+1)} placeholder="Search files…" value={g.query}
              onChange={e => setGroups(groups.with(i, { ...g, query: e.target.value }))}/>
            <button title="Remove group" onClick={() => setGroups(groups.filter(other => other !== g))}><X/></button>
          </div>)}
          <button className="v-new-group" onClick={() => setGroups([...groups, { query: "", color: colors[groups.length % colors.length] }])}>
            <Plus/>New group
          </button>
        </details>
        <details><summary><ChevronDown/>Display</summary>
          {toggle("Arrows", style.arrows, arrows => setStyle({ ...style, arrows }))}
          {slider("Text fade threshold", style.fade, -1, 2, .05, fade => setStyle({ ...style, fade }))}
          {slider("Node size", style.size, .25, 3, .05, size => setStyle({ ...style, size }))}
          {slider("Link thickness", style.thickness, .25, 5, .05, thickness => setStyle({ ...style, thickness }))}
        </details>
        <details><summary><ChevronDown/>Forces</summary>
          {slider("Center force", force.center, 0, 1, .01, center => setForce({ ...force, center }))}
          {slider("Repel force", force.repel, 0, 20, .1, repel => setForce({ ...force, repel }))}
          {slider("Link force", force.link, 0, 2, .05, link => setForce({ ...force, link }))}
          {slider("Link distance", force.distance, 10, 500, 5, distance => setForce({ ...force, distance }))}
        </details>
      </>}
    </div>
  </div>;
}
