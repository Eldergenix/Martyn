import { useEffect, useState, type ReactNode } from "react";
import { blocks, blockText, SavedChecklist } from "./Tasks";
import { renderer } from "./markdown";
import { parseCard, type Checklist } from "../../../../source/shared/chart";

function ChecklistCard({data}: {data:Checklist}) {
  const [done,setDone] = useState<number[]>([]);
  return <section className="nwGenerated">
    <header><strong>{data.title}</strong><small>{done.length} of {data.items.length}</small></header>
    {data.items.map((m,i) => <label key={i}><input type="checkbox" checked={done.includes(i)}
      onChange={e => setDone(e.target.checked ? [...done,i] : done.filter(n => n!==i))}/>{m.label}</label>)}
  </section>;
}

function ChartCard({block}: {block:string}) {
  const [chart,setChart] = useState<ReactNode>();
  useEffect(() => {
    let active = true;
    async function load() {
      const [{createFromReadableStream}, payload] = await Promise.all([
        import("react-server-dom-parcel/client.browser"), window.nullwright!.renderChart(block),
      ]);
      // Only decode Flight produced by the local main process, never raw model output.
      const tree = await createFromReadableStream(new Response(payload).body!);
      if (active) setChart(tree);
    }
    void load().catch(() => { if (active) setChart(<pre>{block}</pre>); });
    return () => { active = false; };
  }, [block]);
  return chart ?? <p role="status">Rendering chart…</p>;
}

export function RichText({text, turnId}: {text:string; turnId?:string}) {
  return <div className="responseText">{blocks(text).map((part,i) => {
    if (!part) return null;
    if (i % 2) {
      const block = blockText(part);
      const data = parseCard(block);
      if (data?.type === "checklist") return turnId ? <SavedChecklist key={i} id={turnId + ":" + i} data={data}/> : <ChecklistCard key={i+part} data={data}/>;
      if (data) return <ChartCard key={i+part} block={block}/>;
    }
    return <div key={i} dangerouslySetInnerHTML={{__html:renderer.render(part)}}/>;
  })}</div>;
}
