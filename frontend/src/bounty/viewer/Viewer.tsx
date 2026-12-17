import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, FileText, FileSpreadsheet, FolderOpen, Globe, Layers, RotateCw, X,
} from "lucide-react";
import { ArtifactReader, type Artifact } from "./ArtifactReader";
import { DocumentReader } from "./DocumentReader";
import { useTabField, useTabStore } from "../TabState";
import type { PageHistory, ViewerAction, ViewerBounds, ViewerBridge, ViewerState } from "../../../../source/shared/viewer";
import { message } from "../reports";
import { PdfReader } from "./PdfReader";
import "../artifacts/artifacts.css";
import "./viewer.css";

type Props = {
  kind: "browser" | "pdf" | "artifact";
  artifact?: Artifact | undefined;
  history: { id: string; label: string; group: string }[];
  selected?: string | undefined;
  select: (id: string) => void;
  url?: string | undefined;
  bridge: ViewerBridge;
  visible: boolean;
  detached?: boolean;
  tabId: string;
  describe: (title: string) => void;
};

export function Viewer({ kind, artifact, history, selected, select, url, bridge, visible, detached, tabId, describe }: Props) {
  return <>
    {kind === "artifact" && !!history.length && <div className="vwTools">
      <select aria-label="Artifact library" value={selected} onChange={e => select(e.target.value)}>
        {!artifact && <option disabled value={selected ?? ""}>Choose an artifact</option>}
        {[...new Set(history.map(item => item.group))].map(group => <optgroup key={group} label={group}>
          {history.filter(item => item.group === group).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </optgroup>)}
      </select>
    </div>}
    {kind === "browser" ? <Browser detached={detached} bridge={bridge} tabId={tabId} describe={describe} url={url || ""} visible={visible}/> :
      kind === "pdf" ? <Documents describe={describe}/> : artifact && selected
        ? <ArtifactReader bridge={bridge} artifact={artifact} identity={selected} key={selected}/>
        : <div className="af-empty"><Layers/><h2>No artifacts yet</h2><p>Research briefs, replies and saved reports appear here.</p></div>}
  </>;
}

function Documents({ describe }: { describe: Props["describe"] }) {
  const picker = useRef<HTMLInputElement>(null);
  const store = useTabStore();
  const [file, setFile] = useState(() => store.get<File | undefined>("file", undefined));
  const [version, setVersion] = useState(0);
  const [issue, setIssue] = useState("");
  const pending = useRef(0);
  useLayoutEffect(() => () => { pending.current++; }, []);
  const choose = () => picker.current?.click();
  function replace(next?: File) {
    pending.current++;
    store.replace(next ? { file: next } : {});
    setIssue(""); setFile(next); setVersion(n => n + 1);
    describe(next?.name ?? "");
  }
  async function open(next?: File) {
    if (!next) return;
    const request = ++pending.current;
    if (!/\.(pdf|docx|csv|tsv)$/i.test(next.name)) {
      setIssue("Choose a PDF, DOCX, CSV or TSV file.");
      return;
    }
    const limit = /\.(csv|tsv)$/i.test(next.name) ? 8 : 25;
    if (next.size > limit * 1024 * 1024) { setIssue("Choose a file up to " + limit + " MB."); return; }
    try {
      // Snapshot the selected bytes, never a path that could later point to a different file.
      const contents = await next.arrayBuffer();
      if (request === pending.current)
        replace(new File([contents], next.name, { type: next.type, lastModified: next.lastModified }));
    } catch { if (request === pending.current) setIssue("Could not read this document."); }
  }
  return <div className="vwFiles" onDragOver={e => e.preventDefault()} onDrop={e => {
    e.preventDefault(); open(e.dataTransfer.files[0]);
  }}>
    <input type="file" ref={picker} hidden accept=".pdf,.docx,.csv,.tsv" onChange={e => {
      open(e.target.files?.[0]); e.target.value = "";
    }}/>
    {issue && <p role="alert" className="vwMessage">{issue}</p>}
    {file ? <>
      <div className="vwTools">
        <button className="icon" title="Open another document" onClick={choose}><FolderOpen/></button>
        <span className="vwFilename" title={file.name}>{file.name}</span>
        <small>{(file.size / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KB</small>
        <button className="icon" title="Close document" onClick={() => replace()}><X/></button>
      </div>
      {/\.pdf$/i.test(file.name) ? <PdfReader key={version} file={file}/> : <DocumentReader key={version} file={file}/>}
    </> : <div className="af-empty">
      <div className="vwFileMarks"><FileText/><FileSpreadsheet/></div>
      <h2>Open a document</h2>
      <p>Drop a PDF, Word document or CSV table here to read it beside your chat. A local copy stays on this device until you close the document or tab.</p>
      <button className="secondary" onClick={choose}><FolderOpen/>Choose file</button>
    </div>}
  </div>;
}

function bounds(box: HTMLElement): ViewerBounds {
  const { x, y, width, height } = box.getBoundingClientRect();
  return { x, y, width, height };
}

function Browser({ bridge, url, visible, detached, tabId, describe }: Pick<Props, "detached" | "bridge" | "visible" | "tabId" | "describe"> & { url: string }) {
  const host = useRef<HTMLDivElement>(null);
  const address = useRef<HTMLInputElement>(null);
  const store = useTabStore();
  const restore = useRef(store.get<PageHistory | undefined>("history", undefined));
  const initialUrl = useRef(restore.current ? "" : url);
  const [state, setState] = useState<ViewerState>({ tabId, url: "", back: false, forward: false, error: "", loading: false });
  const [input, setInput] = useTabField("address", url);
  const [error, setError] = useState("");
  const [opened, setOpened] = useState(false);

  const receive = useEffectEvent((next: ViewerState) => {
    if (next.tabId !== tabId) return;
    setState(next);
    if (next.history) store.set("history", next.history);
    if (next.url && next.url !== state.url) {
      describe(new URL(next.url).hostname);
      if (address.current?.ownerDocument.activeElement !== address.current) setInput(next.url);
    }
  });
  useLayoutEffect(() => {
    const remove = bridge.onViewerState(next => receive(next));
    return () => { remove(); void bridge.viewer({ tabId, kind: "close" }).catch(() => {}); };
  }, [bridge, tabId]);

  // Restoring an inactive tab should not issue any network requests.
  useLayoutEffect(() => {
    if (!visible || !host.current) return;
    if (initialUrl.current) {
      const destination = initialUrl.current;
      initialUrl.current = "";
      void act({ kind: "visit", url: destination, bounds: bounds(host.current) });
      return;
    }
    if (!restore.current) return;
    const history = restore.current;
    restore.current = undefined;
    void act({ kind: "restore", history, bounds: bounds(host.current) });
  }, [visible]);

  // The panel host has moved to its destination document by the passive effect.
  useEffect(() => {
    const target = host.current;
    if (!target || !opened) return;
    // WebContentsView is a native sibling. Hiding its DOM host alone cannot hide the page.
    if (!visible) {
      void bridge.viewer({ tabId, kind: "bounds", bounds: null }).catch(err => setError(message(err)));
      return;
    }
    const document = target.ownerDocument;
    const window = document.defaultView!;
    let last = "";
    const reflow = () => {
      const modal = document.querySelector("dialog[open], [aria-modal=true], .mpMenu");
      const rect = modal || document.hidden || target.closest("[data-panel-gesture]") ? null : bounds(target);
      const key = JSON.stringify(rect);
      if (key === last) return;
      last = key;
      void bridge.viewer({ tabId, kind: "bounds", bounds: rect }).catch(err => setError(message(err)));
    };
    const size = new ResizeObserver(reflow);
    const overlays = new MutationObserver(reflow);
    size.observe(target);
    overlays.observe(document.body, { subtree: true, childList: true, attributes: true,
      attributeFilter: ["open", "aria-modal", "data-panel-gesture"] });
    // A pane can move without changing size when two equally sized views swap.
    const pane = target.closest(".panelSlot");
    if (pane) overlays.observe(pane, { attributes: true, attributeFilter: ["style", "hidden"] });
    window.addEventListener("resize", reflow);
    document.addEventListener("visibilitychange", reflow);
    reflow();
    return () => {
      size.disconnect(); overlays.disconnect();
      window.removeEventListener("resize", reflow);
      document.removeEventListener("visibilitychange", reflow);
    };
  }, [bridge, tabId, opened, visible, detached]);

  async function act(action: ViewerAction) {
    try {
      setError("");
      if (action.kind === "visit" || action.kind === "restore") setOpened(true);
      await bridge.viewer({ ...action, tabId });
    } catch (err) {
      if (!opened) setOpened(false);
      setError(message(err));
    }
  }
  function visit() {
    if (!host.current || !input.trim()) return;
    const addressText = input.trim();
    const destination = /^[a-z][a-z0-9+.-]*:/i.test(addressText) ? addressText : "https://" + addressText;
    address.current?.blur();
    void act({ kind: "visit", url: destination, bounds: bounds(host.current) });
  }
  return <>
    <form className="vwTools" onSubmit={event => { event.preventDefault(); visit(); }}>
      <button className="icon" type="button" disabled={!state.back} title="Back" onClick={() => void act({ kind: "back" })}><ArrowLeft/></button>
      <button className="icon" type="button" disabled={!state.forward} title="Forward" onClick={() => void act({ kind: "forward" })}><ArrowRight/></button>
      <button className="icon" type="button" disabled={!opened} title={state.loading ? "Stop loading" : "Reload"}
        onClick={() => void act({ kind: state.loading ? "stop" : "reload" })}>{state.loading ? <X/> : <RotateCw/>}</button>
      <div className="vwUrl" onBlur={e => {
        if (state.url && !e.currentTarget.contains(e.relatedTarget)) setInput(state.url);
      }}>
        <input ref={address} aria-label="Website address" placeholder="https://example.org" spellCheck={false} autoComplete="off"
          value={input} onChange={e => setInput(e.target.value)} onFocus={e => e.target.select()}
          onKeyDown={e => {
            if (e.key === "Escape") { e.stopPropagation(); setInput(state.url || url); address.current?.blur(); }
          }}/>
        <button className="icon" type="submit" disabled={!input.trim()} title="Go to address"
          onMouseDown={e => e.preventDefault()}><ArrowRight/></button>
      </div>
    </form>
    {(error || state.error) && <p className="vwMessage" role="alert">{error || state.error}</p>}
    <div ref={host} className="vwBrowser" aria-busy={state.loading}>
      {!opened && <div className="af-empty">
        <Globe/><h2>Open a website</h2>
        <p>HTTPS addresses are saved locally until you close this tab. Sign-ins stay in this session.</p>
        {input.trim() ? <button className="secondary" onClick={visit}>Visit website<ArrowRight/></button> :
          <button className="secondary" onClick={() => address.current?.focus()}>Enter address</button>}
      </div>}
    </div>
  </>;
}
