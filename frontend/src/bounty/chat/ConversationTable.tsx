import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Maximize2, X } from "lucide-react";
import { ThreadTip } from "./ThreadTip";
import "./conversation-table.css";

function precedingHeading(el: HTMLElement) {
  const headings = el.closest(".responseText")?.querySelectorAll("h1,h2,h3,h4,h5,h6");
  return Array.from(headings ?? []).findLast(h => el.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_PRECEDING)
    ?.textContent?.trim() ?? "";
}

function ExpandedTable({html, heading, close}: {html:string; heading:string; close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { dialog.current!.showModal(); }, []);
  return <dialog ref={dialog} aria-label={heading || "Table"} className="expandedTable" onClose={close}
    onClick={e => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
    <div className="expandedTableBody">
      <div className="expandedTableTitle">
        {heading && <span dir="auto">{heading}</span>}
        <button type="button" className="icon" aria-label="Close table" onClick={() => dialog.current?.close()}><X/></button>
      </div>
      <div className="tableViewport" tabIndex={0} role="region" aria-label="Table"
        dangerouslySetInnerHTML={{__html:html}}/>
    </div>
  </dialog>;
}

// The HTML always comes from our Markdown renderer, which escapes raw HTML.
export function ConversationTable({html, streaming}: {html:string; streaming:boolean}) {
  const viewport = useRef<HTMLDivElement>(null);
  const markup = useMemo(() => ({ __html: html }), [html]);
  const [overflow, setOverflow] = useState(false);
  const [expanded, setExpanded] = useState<{html:string; heading:string}>();
  useLayoutEffect(() => {
    if (streaming) return;
    const el = viewport.current!;
    // React may replace the HTML subtree while the viewport stays mounted.
    // Read the live table and exclude the button's trailing scroll margin.
    const measure = () => {
      if (el.clientWidth && el.firstElementChild) setOverflow(el.firstElementChild.scrollWidth > el.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(el.firstElementChild!);
    return () => observer.disconnect();
  }, [html, streaming]);

  const scrollable = !streaming && overflow;
  return <div className="conversationTable" dir="auto">
    <div ref={viewport} className="tableViewport"
      {...(scrollable && {tabIndex:0, role:"region", "aria-label":"Table, scrolls sideways"})}
      dangerouslySetInnerHTML={markup}/>
    {(scrollable || expanded) && <ThreadTip label="Expand table">
      <button type="button" className="icon" aria-label="Expand table" aria-haspopup="dialog"
        onClick={() => setExpanded({html, heading:precedingHeading(viewport.current!)})}><Maximize2/></button>
    </ThreadTip>}
    {expanded && <ExpandedTable {...expanded} close={() => setExpanded(undefined)}/>}
  </div>;
}
