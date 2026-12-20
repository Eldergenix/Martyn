import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AppWindowMac, ArrowUp, Copy, Download, Ellipsis, File, FileText, Globe, Plus, Search, Share, Square } from "lucide-react";
import { chatProviders, turnLimit, type BranchSource, type Model, type NullwrightBridge } from "../../../source/shared/nullwright";
import github from "./brand/github.svg";
import { panes } from "./SidePanel";
import { useReadingPosition, useTabField, useTabStore } from "./TabState";
import type { usePanelTabs } from "./usePanelTabs";
import type { Panel, Tab } from "./panelLayout";
import { DiffSummary, diffFiles } from "./chat/DiffSummary";
import { ThreadTip } from "./chat/ThreadTip";
import { GitReviewBody } from "./chat/GitReview";
import { RichText } from "./chat/RichText";
import { transcript, type Thread, type Turn } from "./chat/history";
import { modelEffort, visibleModels } from "./models/selection";
import { moveMenuFocus, usePickerMenu } from "./models/usePickerMenu";
import { markdown, message, type Report } from "./reports";
import "./panel-tools.css";

type Dock = ReturnType<typeof usePanelTabs>;
type Context = { thread: Thread | undefined; scope: string; threadId: string; visible: boolean };
type WithBridge = { bridge: NullwrightBridge };
type Result = { label: string; detail: string; icon: ReactNode; open(): void };

function ShortcutIcon({ kind }: { kind: "sideChat" | "terminal" | "changes" | "page" }) {
  return <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
    {kind === "sideChat" ? <path d="M14 7.9a6 5.6 0 1 0-3.9 5.3l3.5.4-.8-2.4A5.4 5.4 0 0 0 14 7.9ZM6 8h4M8 6v4"/> :
      kind === "terminal" ? <><rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2"/><path d="m5 6 1.65 1.65L5 9.3M8.5 9.5h2.4"/></> :
      <><rect x="2.8" y="2.4" width="10.4" height="11.2" rx="2"/><path d={kind === "changes" ? "M6.4 6.15h3.2M8 4.55v3.2M6.4 10.7h3.2" : "M5.9 6.5h4.2M5.9 9.5h2.6"}/></>}
  </svg>;
}

export function ActionMenu({ label, icon, children }: {
  label: string; icon: ReactNode; children: ReactNode;
}) {
  const { anchor, trigger, panel, show, close, host } = usePickerMenu("end");
  useLayoutEffect(() => {
    if (anchor) panel.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus();
  }, [anchor, panel]);
  return <>
    <ThreadTip label={label}><button ref={trigger} className="icon panelAction" aria-label={label} aria-expanded={!!anchor}
      aria-haspopup="menu" onClick={() => anchor ? close() : show()} onKeyDown={e => {
        if (e.key === "ArrowDown") { e.preventDefault(); show(); }
      }}>{icon}</button></ThreadTip>
    {anchor && host && createPortal(<div className="mpMenu panelMenu" ref={panel} style={anchor} role="menu" aria-label={label}
      onClick={close} onKeyDown={e => {
        if (e.key === "Escape" || e.key === "Tab") close();
        else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) moveMenuFocus(e.currentTarget, e.key, e.target as HTMLElement);
        else return;
        e.stopPropagation(); e.preventDefault();
      }}>{children}</div>, host)}
  </>;
}

export function ShareButton({ bridge, report, thread, draft }: WithBridge & {
  report: Report | undefined; thread: Thread | undefined; draft: string;
}) {
  const [status, setStatus] = useState("");
  const available = !!(report || thread?.turns.length || draft.trim());
  async function share(save: boolean) {
    const title = report?.title || thread?.title || "Draft";
    const text = report ? markdown(report) : thread?.turns.map(turn =>
      "## You\n\n" + turn.prompt + (turn.response ? "\n\n## " + turn.model + "\n\n" + turn.response : "")
    ).join("\n\n") || draft;
    try {
      if (save) await bridge.exportArtifact(title, text, "markdown");
      else { await navigator.clipboard.writeText(text); setStatus("Copied"); }
    } catch (error) { setStatus(message(error)); }
    setTimeout(() => setStatus(""), 2200);
  }
  return <>
    <ActionMenu label="Share" icon={<Share/>}>
      {!available && <div className="panelMenuHeading">Open a conversation or report to share it.</div>}
      <button role="menuitem" disabled={!available} onClick={() => share(false)}><Copy/>Copy as Markdown</button>
      <button role="menuitem" disabled={!available} onClick={() => share(true)}><Download/>Save Markdown…</button>
    </ActionMenu>
    {status && <span className="toast" role="status">{status}</span>}
  </>;
}

// Respect the same explicit folder and branch choice as the main composer.
async function branchFor(bridge: NullwrightBridge, scope: string, threadId: string) {
  const folder = await bridge.chatFolder(scope);
  if (!folder) return;
  const saved = localStorage.getItem("nullwright:branch:" + threadId);
  const branch = folder.branches.find(name => saved === folder.id + ":" + name)
    ?? folder.branches.find(name => name === folder.current);
  if (branch) return { scope, branch, folderId: folder.id };
}

function webAddress(raw: string) {
  // Dotted filenames (including README.md) can also be valid domains.
  // Never navigate a file search unless the user supplies a web scheme.
  if (!/^https?:\/\//i.test(raw) || /\s/.test(raw)) return;
  try {
    const url = new URL(raw);
    if (!url.username && !url.password) return url.href;
  } catch { /* A partial address may still match a file. */ }
}

export function PanelLauncher({ dock, tab, thread, scope, threadId, visible, artifacts }: Context & {
  dock: Dock; tab: Tab; artifacts: { id: string; label: string; group: string }[];
}) {
  const { bridge } = dock;
  const store = useTabStore();
  const [query, setQuery] = useTabField("search", "");
  const [index, setIndex] = useState(0);
  const [issue, setIssue] = useState("");
  const [files, setFiles] = useState<{ source: BranchSource; paths: string[] }>();
  const input = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const term = query.trim().toLowerCase();
  const url = webAddress(query.trim());
  const search = visible && !!term && !url;
  useEffect(() => {
    if (visible) input.current?.focus({ preventScroll: true });
    return () => { request.current++; };
  }, [visible, scope]);
  useEffect(() => {
    if (!search || !threadId) return;
    let active = true;
    setFiles(undefined);
    branchFor(bridge, scope, threadId).then(async source => {
      if (!source || !active) return;
      const paths = await bridge.branchFiles(source);
      if (active) setFiles({ source, paths });
    }).catch(() => { if (active) setIssue("Couldn’t list files on this branch."); });
    return () => { active = false; };
  }, [bridge, search, scope, threadId]);
  function open(next: Panel & Pick<Tab, "title">) {
    request.current++;
    dock.replaceLauncher(tab.id, next);
  }
  async function read(source: BranchSource, path: string) {
    const id = ++request.current;
    try {
      const text = await bridge.branchFile(source, path);
      if (id !== request.current) return;
      store.replace({ text, heading: path, branch: source.branch });
      open({ kind: "file", title: path.split("/").pop() || path });
    } catch { if (id === request.current) setIssue("Choose a UTF-8 text file under 48 KB."); }
  }
  const results: Result[] = [];
  if (url) results.push({ label: url, detail: "Open in browser", icon: <Globe/>, open: () => open({ kind: "browser", url }) });
  const pr = thread?.pr;
  if (pr && (!term || ("PR #" + pr.number + " " + pr.title).toLowerCase().includes(term))) {
    results.push({ label: "PR #" + pr.number, detail: "File", icon: <img src={github} alt=""/>, open: () => open({ kind: "changes" }) });
  }
  if (search && files) {
    for (const path of files.paths) {
      if (path.toLowerCase().includes(term)) results.push({ label: path, detail: files.source.branch, icon: <File/>, open: () => read(files.source, path) });
      if (results.length === 8) break;
    }
  }
  for (const item of artifacts) {
    if (results.length >= (term ? 8 : 1)) break;
    if (!term || item.label.toLowerCase().includes(term)) results.push({
      label: item.label, detail: item.group, icon: <FileText/>, open: () => open({ kind: "artifact", turnId: item.id }),
    });
  }
  for (const existing of dock.tabs) {
    if (!existing.title || !existing.title.toLowerCase().includes(term) || results.length >= (term ? 8 : 1)) continue;
    results.push({ label: existing.title, detail: "Open tab", icon: <File/>, open: () => dock.select(existing.id) });
  }
  const selected = Math.min(index, results.length - 1);
  useLayoutEffect(() => {
    if (term && visible) input.current?.closest(".panelHome")?.querySelector("[data-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [selected, visible, term]);
  const floating = dock.floating.some(item => item.tab.id === tab.id);
  return <div className="panelStart">
    <div className="panelHome">
      <form className="panelSearch" onSubmit={e => { e.preventDefault(); results[selected]?.open(); }}>
        <Search/><input ref={input} aria-label="Search files or enter a URL" placeholder="Search files or enter a URL"
          value={query} autoComplete="off" spellCheck={false} onChange={e => {
            request.current++; setQuery(e.target.value); setIssue(""); setIndex(0);
          }} onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape" && query) { e.stopPropagation(); e.preventDefault(); request.current++; setQuery(""); setIssue(""); setIndex(0); }
            if (results.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault(); setIndex((selected + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
            }
          }}/>
      </form>
      {issue && <p role="alert">{issue}</p>}
      {!term && <>
        <div className="panelSection">Open
          <ActionMenu label="More options" icon={<Ellipsis/>}>
            <button role="menuitem" onClick={() => dock.add({ kind: "new" })}><Plus/>New tab</button>
            {(["browser", "pdf", "artifact", "reports", "tasks", "activity", "findings"] as const).map(kind => {
              const { Icon, label } = panes[kind];
              return <button key={kind} role="menuitem" onClick={() => open({ kind })}><Icon/>{label}</button>;
            })}
            <hr/>
            {floating ? <button role="menuitem" onClick={() => dock.dockBack(tab.id)}><AppWindowMac/>Move to main window</button> :
              <button role="menuitem" onClick={() => dock.detach(tab.id, tab.bounds ?? {
                x: window.screenX + 80, y: window.screenY + 80, width: 480, height: 640,
              })}><AppWindowMac/>Move to new window</button>}
          </ActionMenu>
        </div>
        <div className="panelTiles">
          {(["sideChat", "terminal", "changes", "page"] as const).map(kind => {
            const label = panes[kind].label;
            return <button key={kind} title={label} onClick={() => open({ kind })}>
              <ShortcutIcon kind={kind}/>{label}
            </button>;
          })}
        </div>
      </>}
      <div className="panelSection">{term ? "Results" : "Suggested"}</div>
      <div className="panelResults">
        {results.map((row, i) => <button key={i} title={row.label} data-selected={!!term && selected === i} onClick={row.open}>
          {row.icon}<span>{row.label}<small>{row.detail}</small></span>
        </button>)}
        {!results.length && <p>{term ? "No matching files. Try a different name or a URL starting with https://." : "Open a file or link a pull request to see suggestions here."}</p>}
      </div>
    </div>
  </div>;
}

export function PanelChanges({ bridge, thread, scope, threadId, visible }: Context & WithBridge) {
  const [source, setSource] = useState<BranchSource>();
  const [status, setStatus] = useState("");
  const pr = thread?.pr;
  useEffect(() => {
    if (pr || !visible) return;
    let active = true;
    setSource(undefined); setStatus("Loading changes…");
    branchFor(bridge, scope, threadId).then(next => {
      if (active) { setSource(next); setStatus(""); }
    }).catch(() => { if (active) setStatus("Couldn’t open the linked branch."); });
    return () => { active = false; };
  }, [bridge, scope, threadId, pr, visible]);
  const patches = thread?.turns.filter(turn => turn.response?.includes("@@ -") && diffFiles(turn.response).length) ?? [];
  return <div className="panelChanges">
    {pr ? <GitReviewBody bridge={bridge} pr={pr}/> : source ? <GitReviewBody bridge={bridge} source={source}/> :
      (status || !patches.length) && <p>{status || "Choose a Git folder in the composer or link a pull request to review changes."}</p>}
    {patches.map(turn => <section key={turn.id}><strong>{turn.prompt}</strong><DiffSummary text={turn.response!}/></section>)}
  </div>;
}

export function PanelPage({ readOnly, bridge, rename, attach }: WithBridge & {
  readOnly: boolean; rename(title: string): void; attach(text: string): void;
}) {
  const [title, setTitle] = useTabField("heading", "");
  const [text, setText] = useTabField("text", "");
  const [issue, setIssue] = useState("");
  const branch = useTabStore().get("branch", "");
  return <div className="panelPage">
    {readOnly ? <small>{branch} · {title}</small> : <input aria-label="Page title" placeholder="Untitled page"
      value={title} maxLength={120} onChange={e => { setTitle(e.target.value); rename(e.target.value.trim()); }}/>}
    <textarea aria-label={readOnly ? "File preview" : "Page content"} readOnly={readOnly} value={text}
      placeholder="Start writing…" onChange={e => setText(e.target.value)}/>
    {issue && <p role="alert">{issue}</p>}
    <div className="actions">
      <button className="secondary" disabled={!text.trim()} onClick={() => attach(text)}>Add to chat</button>
      <button className="secondary" disabled={!text.trim()} onClick={() => bridge.exportArtifact(title || "Page", text, readOnly ? "text" : "markdown")
        .catch(e => setIssue(message(e)))}><Download/>Save as…</button>
    </div>
  </div>;
}

export function PanelChat({ bridge, selected, models, settings, attach, learningScope }: WithBridge & {
  learningScope?: { thread: string; project: string };
  selected: string; models: Model[]; settings(): void; attach(text: string): void;
}) {
  const [turns, setTurns] = useTabField<Turn[]>("sideTurns", []);
  const [draft, setDraft] = useTabField("sideDraft", "");
  const [choice, setChoice] = useTabField("sideModel", "");
  const [issue, setIssue] = useState("");
  const [pending, setPending] = useState("");
  const [partial, setPartial] = useState("");
  const current = useRef("");
  const scroll = useReadingPosition<HTMLDivElement>("sideScroll");
  const options = visibleModels(models, choice || selected).filter(m => chatProviders.includes(m.provider));
  const model = options.find(m => m.id === (choice || selected));
  useEffect(() => () => {
    const id = current.current;
    current.current = "";
    if (id) void bridge.cancelChat(id).catch(() => {});
  }, [bridge]);
  useLayoutEffect(() => {
    if (scroll.current && (pending || turns.length)) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [turns, pending, partial, scroll]);
  async function send() {
    const prompt = draft.trim();
    if (!model || current.current || !prompt) return;
    const id = crypto.randomUUID();
    current.current = id;
    setPending(prompt); setIssue(""); setPartial("");
    try {
      const response = await bridge.chat(id, model.id, transcript({ turns }, prompt), "", modelEffort(model),
        delta => { if (current.current === id) setPartial(text => text + delta); });
      if (current.current !== id) return;
      setTurns(old => [...old, { id, prompt, response, provider: model.provider, model: model.label, status: "answered" }]);
      if (learningScope) void bridge.learn({ ...learningScope, id, prompt, answer: response, model: model.provider + " · " + model.label })
        .catch(() => setIssue("Couldn’t save the local Glimmer lesson."));
      setDraft("");
    } catch (error) { if (current.current === id) setIssue(message(error)); }
    finally { if (current.current === id) { current.current = ""; setPending(""); setPartial(""); } }
  }
  return <div className="panelChat">
    <div className="panelMessages" ref={scroll}>
      {!turns.length && !pending && <p>Ask a question here. Only this side chat is sent to the selected model.</p>}
      {turns.map(turn => <div key={turn.id}>
        <p dir="auto">{turn.prompt}</p><RichText text={turn.response || ""}/>
        <button className="subtle" onClick={() => attach(turn.response || "")}>Add to chat</button>
      </div>)}
      {pending && <div><p dir="auto">{pending}</p><RichText text={partial || "Thinking…"} streaming/></div>}
    </div>
    {issue && <p role="alert">{issue}</p>}
    <form onSubmit={e => { e.preventDefault(); void send(); }}>
      <textarea placeholder="Ask a question" aria-label="Side chat message" maxLength={turnLimit}
        value={pending ? "" : draft} disabled={!!pending} onChange={e => setDraft(e.target.value)}
        onKeyDown={e => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
        }}/>
      <div className="actions">
        {options.length ? <select aria-label="Side chat model" value={model?.id || ""} disabled={!!pending} onChange={e => setChoice(e.target.value)}>
          <option value="" disabled>Choose model</option>
          {options.map(m => <option value={m.id} key={m.id}>{m.label}</option>)}
        </select> : <button className="subtle" type="button" onClick={settings}>Connect a provider</button>}
        <span className="spacer"/>
        {pending ? <button className="icon" type="button" title="Stop" onClick={() => {
          const id = current.current;
          current.current = ""; setPending(""); setPartial("");
          void bridge.cancelChat(id).catch(e => setIssue(message(e)));
        }}><Square/></button> :
          <button className="icon" type="submit" title="Send" disabled={!model || !draft.trim()}><ArrowUp/></button>}
      </div>
    </form>
  </div>;
}
