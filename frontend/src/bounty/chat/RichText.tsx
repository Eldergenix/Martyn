import { createContext, useContext, memo, useEffect, useState, type ReactNode } from "react";
import { blocks, blockText, SavedChecklist } from "./Tasks";
import { ConversationTable } from "./ConversationTable";
import { renderer } from "./markdown";
import MarkdownIt from "markdown-it";
import type { ActivityItem } from "../../../../source/shared/activity";

import { Check, Copy } from "lucide-react";
import { DiffSummary, fencedPatch, PatchSummary } from "./DiffSummary";
import { ThreadTip } from "./ThreadTip";
import { parseCard, type Checklist } from "../../../../source/shared/chart";

export const OpenLink = createContext<((url: string) => void) | undefined>(undefined);
export const SourceActivity = createContext<readonly ActivityItem[]>([]);

// Enable inline citations only for URLs actually returned in this turn.
// Leave thumbnails, document validation, images and arbitrary HTML disabled.
const citations = new MarkdownIt({ html: false, linkify: false, breaks: true }).disable("image");
citations.renderer.rules.link_open = (tokens, i, _options, env: { urls: Set<string> }) => {
  const href = tokens[i].attrGet("href");
  if (!href || !env.urls.has(href) || !/^https?:\/\//.test(href)) return "<a>";
  const url = citations.utils.escapeHtml(href);
  return '<a class="actCitation" href="' + url + '" title="' + url + '" rel="noopener noreferrer">';
};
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

function CodeBlock({ text, language, streaming }: { text: string; language: string; streaming: boolean }) {
  const [status, setStatus] = useState("");
  async function copy() {
    try { await navigator.clipboard.writeText(text); setStatus("Copied"); }
    catch { setStatus("Copy failed"); }
    setTimeout(() => setStatus(""), 1600);
  }
  return <div className="codeBlock">
    <div className="codeBar"><span>{language}</span>
      {!streaming && <ThreadTip label={status || "Copy code"}>
        <button type="button" className="icon" aria-label={status || "Copy code"} onClick={copy}>
          {status === "Copied" ? <Check/> : <Copy/>}
        </button>
      </ThreadTip>}
    </div>
    <pre tabIndex={0} dir="ltr"><code>{text}</code></pre>
  </div>;
}

const Markdown = memo(function Markdown({source, streaming}: {source:string; streaming:boolean}) {
  const activity = useContext(SourceActivity);
  const urls = new Set(activity.flatMap(item => item.sources?.map(s => s.url) ?? []));
  const markdown = urls.size ? citations : renderer;
  const env = { urls };
  const tokens = markdown.parse(source, env);
  const render = (from:number, to:number) => markdown.renderer.render(tokens.slice(from, to), markdown.options, env);
  const parts: ReactNode[] = [];
  let start = 0;
  let lines: string[] | undefined;
  // Keep block quotes and lists intact. Only split at complete top-level boundaries.
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type === "fence" && token.level === 0 && token.map) {
      if (start < i) parts.push(<div key={start} dangerouslySetInnerHTML={{__html:render(start, i)}}/>);
      const language = token.info.trim().split(/\s+/)[0];
      const diff = !streaming && /^(diff|patch)$/i.test(language);
      const closed = diff && (lines ??= source.split(/\r?\n/))[token.map[1] - 1]?.trim().startsWith(token.markup);
      const files = closed ? fencedPatch(token.content) : [];
      parts.push(files.length ? <PatchSummary key={i} files={files} patch={token.content}/> :
        <CodeBlock key={i} language={language} text={token.content} streaming={streaming}/>);
      start = i + 1;
      continue;
    }
    if (tokens[i].type !== "table_open" || tokens[i].level !== 0) continue;
    let end = i + 1;
    while (end < tokens.length && tokens[end].type !== "table_close") end++;
    if (end === tokens.length) break;
    if (start < i) parts.push(<div key={start} dangerouslySetInnerHTML={{__html:render(start, i)}}/>);
    parts.push(<ConversationTable key={i} html={render(i, end + 1)} streaming={streaming}/>);
    start = end + 1;
    i = end;
  }
  if (start < tokens.length) parts.push(<div key={start} dangerouslySetInnerHTML={{__html:render(start, tokens.length)}}/>);
  return <>{!streaming && source.includes("@@ -") && <DiffSummary text={source} skipFenced/>}{parts}</>;
});

export function RichText({text, turnId, streaming = false}: {text:string; turnId?:string; streaming?:boolean}) {
  const open = useContext(OpenLink);
  return <div className="responseText" onClick={event => {
    const link = (event.target as Element).closest<HTMLAnchorElement>("a.actCitation[href]");
    if (!link) return;
    event.preventDefault();
    open?.(link.href);
  }}>{(streaming ? [text] : blocks(text)).map((part,i) => {
    if (!part) return null;
    if (i % 2) {
      const block = blockText(part);
      const data = parseCard(block);
      if (data?.type === "checklist") return turnId ? <SavedChecklist key={i} id={turnId + ":" + i} data={data}/> : <ChecklistCard key={i+part} data={data}/>;
      if (data) return <ChartCard key={i+part} block={block}/>;
    }
    return <Markdown key={i} source={part} streaming={streaming}/>;
  })}</div>;
}
