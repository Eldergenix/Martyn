import { useEffect, useMemo, useRef, useState } from "react";
import { Maximize, Minus, Plus, X } from "lucide-react";
import type { ArtexGraph } from "../../../../source/shared/artex";
import { kindColor, kindLabel, layout, trim, type Placed } from "./graph";
import "../vault/graph.css";

type Props = { graph: ArtexGraph; kinds: readonly string[]; mode: "surface" | "exploration"; label: string };
type Position = { x: number; y: number };
type Drag = { start: Position; origin: Position; point?: Placed | undefined; moved: boolean };
const initial = { zoom: 1, x: 0, y: 0 };

/** Pan, zoom and inspect an ARTEX graph. Shares the Knowledge vault canvas. */
export function GraphView({ graph, kinds, mode, label }: Props) {
  const present = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of graph.nodes) counts.set(n.kind, (counts.get(n.kind) ?? 0) + 1);
    return [...counts].sort((a, b) => {
      const i = kinds.indexOf(a[0]), j = kinds.indexOf(b[0]);
      return (i < 0 ? 99 : i) - (j < 0 ? 99 : j);
    });
  }, [graph, kinds]);
  const [hiddenKinds, setHiddenKinds] = useState(new Set<string>());
  const [untestedOnly, setUntestedOnly] = useState(false);
  const [query, setQuery] = useState("");
  const shown = useMemo(() => trim(graph, n => !hiddenKinds.has(n.kind) && (!untestedOnly || (n.inScope !== false && !n.tested))),
    [graph, hiddenKinds, untestedOnly]);
  const { points, edges, index, width, height } = useMemo(() => layout(shown), [shown]);
  const [view, setView] = useState(initial);
  const [moved, setMoved] = useState(new Map<string, Position>());
  const [hover, setHover] = useState("");
  const [selected, setSelected] = useState("");
  const [size, setSize] = useState({ w: 0, h: 0 });
  const canvas = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSize({ w: entry!.contentRect.width, h: entry!.contentRect.height }));
    observer.observe(canvas.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { setView(initial); setMoved(new Map()); setHover(""); }, [points]);
  const scale = view.zoom * Math.max(.05, Math.min(1.4, (size.w - 120) / (width || 1), (size.h - 120) / (height || 1)));
  const term = query.trim().toLowerCase();
  const matched = (p: Placed) => !term || p.node.label.toLowerCase().includes(term) || p.node.detail.some(d => d.toLowerCase().includes(term));
  const focus = index.get(hover || selected);
  const pick = index.get(selected);
  const radius = (p: Placed) => {
    const base = mode === "exploration" && p.node.kind === "finding" ? 9 : mode === "exploration" && p.node.kind === "goal" ? 8 : 5;
    return (base + Math.min(7, Math.sqrt(p.degree) * 1.4)) * Math.sqrt(Math.min(2, Math.max(.35, scale)));
  };
  const pos = (p: Placed) => { const { x, y } = moved.get(p.node.id) ?? p; return { x: x * scale, y: y * scale }; };
  function zoom(factor: number, x = 0, y = 0) {
    setView(v => {
      const z = Math.max(.15, Math.min(16, v.zoom * factor));
      return { zoom: z, x: x + (v.x - x) * z / v.zoom, y: y + (v.y - y) * z / v.zoom };
    });
  }
  const fit = () => { setView(initial); setMoved(new Map()); };
  const fill = (p: Placed) => p.node.inScope === false ? "var(--ax-other)" : kindColor(kinds, p.node.kind);
  // Surface: a hollow ring marks an untested asset, so tested state is never color alone.
  const hollow = (p: Placed) => mode === "surface" && p.node.inScope !== false && !p.node.tested;
  // Label hubs and key nodes; leaves get labels on hover, selection or zoom.
  const key = (p: Placed) => p.degree >= 3 || ["goal", "finding", "root_domain", "company"].includes(p.node.kind);
  const textOpacity = (p: Placed) => {
    if (p === focus || (focus && p.adjacent.has(focus.node.id))) return 1;
    const zoomed = Math.max(0, Math.min(1, 2.6 * scale - 1.1));
    return key(p) ? Math.max(.9, zoomed) : zoomed;
  };

  return <div className="ax-graph">
    <div className="ax-graphTools">
      <label className="search"><input aria-label={"Search " + label} placeholder="Search nodes" value={query} onChange={e => setQuery(e.target.value)}/>
        {query && <button className="icon" title="Clear search" onClick={() => setQuery("")}><X/></button>}</label>
      <div className="ax-legend" role="group" aria-label="Node types">
        {present.map(([kind, n]) => <button key={kind} aria-pressed={!hiddenKinds.has(kind)} title={(hiddenKinds.has(kind) ? "Show " : "Hide ") + kindLabel(kind)}
          onClick={() => { const next = new Set(hiddenKinds); if (!next.delete(kind)) next.add(kind); setHiddenKinds(next); }}>
          <i style={{ background: kindColor(kinds, kind) }}/>{kindLabel(kind)}<small>{n}</small></button>)}
        {mode === "surface" && <button aria-pressed={untestedOnly} onClick={() => setUntestedOnly(!untestedOnly)} title="Show only in-scope assets ARTEX has not tested">
          <i className="ax-hollow"/>Untested only</button>}
      </div>
    </div>
    <div className="v-graph">
      <svg ref={canvas} className="v-map" tabIndex={0} aria-label={label} role="group"
        onKeyDown={e => {
          if (e.key === "+" || e.key === "=") zoom(1.25);
          else if (e.key === "-") zoom(.8);
          else if (e.key === "0") fit();
          else if (e.key === "Escape") setSelected("");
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
          if (d.point) setMoved(new Map(moved).set(d.point.node.id, { x: x / scale, y: y / scale }));
          else setView({ ...view, x, y });
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          if (d && !d.moved) setSelected(d.point && d.point.node.id !== selected ? d.point.node.id : "");
        }}
        onLostPointerCapture={() => { drag.current = null; }}>
        <g transform={"translate(" + (size.w / 2 + view.x) + " " + (size.h / 2 + view.y) + ")"}>
          <g pointerEvents="none">
            {edges.map(({ from, to }) => {
              const a = pos(from), b = pos(to);
              const active = focus === from || focus === to;
              return <line key={from.node.id + "\0" + to.node.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                stroke={active ? "var(--v-accent)" : "var(--v-edge)"} strokeWidth={active ? 1.6 : 1}
                opacity={focus && !active ? .14 : term ? .35 : 1}/>;
            })}
          </g>
          {points.map(p => {
            const active = p === focus, near = !!focus && p.adjacent.has(focus.node.id);
            const { x, y } = pos(p), r = radius(p), hit = matched(p);
            const dim = (focus && !active && !near) || (term && !hit);
            const opacity = textOpacity(p);
            return <g className="v-node" key={p.node.id} data-id={p.node.id} transform={"translate(" + x + " " + y + ")"}
              role="button" tabIndex={0} aria-label={kindLabel(p.node.kind) + ": " + p.node.label} aria-pressed={p.node.id === selected}
              opacity={dim ? .16 : 1}
              onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelected(p.node.id === selected ? "" : p.node.id); } }}
              onFocus={() => setHover(p.node.id)} onBlur={() => setHover("")}
              onPointerEnter={() => setHover(p.node.id)} onPointerLeave={() => setHover("")}>
              <title>{kindLabel(p.node.kind) + ": " + p.node.label + (p.node.detail.length ? "\n" + p.node.detail.slice(0, 3).join("\n") : "")}</title>
              <circle r={Math.max(10, r + 3)} fill="transparent"/>
              {hollow(p) ?
                <circle r={r} fill="var(--v-canvas)" stroke={fill(p)} strokeWidth={2}/> :
                <circle r={r} fill={fill(p)} stroke="var(--v-canvas)" strokeWidth={2}/>}
              {(active || p.node.id === selected) && <circle r={r + 4} fill="none" stroke="var(--v-accent)" strokeWidth={2}/>}
              {opacity > 0 && <text textAnchor="middle" y={r + 14} opacity={opacity}>
                {p.node.label.length > 42 ? p.node.label.slice(0, 40) + "…" : p.node.label}</text>}
            </g>;
          })}
        </g>
      </svg>
      {!points.length && <p className="v-nothing">{graph.nodes.length ? "No nodes match these filters" : "Nothing to show yet"}</p>}
      {(shown.hidden > 0 || graph.truncated) && <small className="v-limit">
        {shown.hidden > 0 ? "Showing the " + points.length + " best-connected nodes of " + (points.length + shown.hidden) + ". Hide a type to see more." :
          "ARTEX returned a partial graph."}</small>}
      <div className="v-settings"><div className="v-tools">
        <button title="Zoom out" onClick={() => zoom(.8)}><Minus/></button>
        <button title="Fit graph" onClick={fit}><Maximize/></button>
        <button title="Zoom in" onClick={() => zoom(1.25)}><Plus/></button>
      </div></div>
      {pick && <aside className="ax-inspect" aria-label="Node details">
        <header><i style={{ background: fill(pick) }} className={hollow(pick) ? "ax-hollowDot" : undefined}/>
          <small>{kindLabel(pick.node.kind)}</small><span className="spacer"/>
          <button className="icon" title="Close details" onClick={() => setSelected("")}><X/></button></header>
        <strong>{pick.node.label}</strong>
        {mode === "surface" && <p>{pick.node.inScope === false ? "Outside the scope, shown to connect assets" : pick.node.tested ? "Tested by ARTEX" : "Not tested yet"}</p>}
        {pick.node.detail.map((line, i) => <p key={i}>{line}</p>)}
        <small>{pick.degree} {pick.degree === 1 ? "link" : "links"}</small>
        {pick.adjacent.size > 0 && <nav>{[...pick.adjacent].slice(0, 12).map(id => {
          const n = index.get(id)!;
          return <button key={id} onClick={() => setSelected(id)}><i style={{ background: fill(n) }}/>{n.node.label}</button>;
        })}</nav>}
      </aside>}
    </div>
  </div>;
}
