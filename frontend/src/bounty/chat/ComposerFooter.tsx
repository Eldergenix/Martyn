import type { ProjectView } from "../projects/ProjectMessages";
import { projectTranscript } from "../projects/projectRuntime";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Bug, Check, ChevronDown, ChevronRight, FileText, Folder, FolderOpen, FolderPlus, GitBranch, Paperclip, Pencil, Search, Unlink } from "lucide-react";
import { sessionCost } from "../../../../source/shared/sessionCost";
import { severities } from "../artifacts/fields";
import { useFindingRows } from "./findings";
import type { Report } from "../reports";
import { contextLimit, type BranchSource, type ChatFolder, type Model, type NullwrightBridge } from "../../../../source/shared/nullwright";
import { useI18n } from "../i18n";
import { moveMenuFocus, usePickerMenu } from "../models/usePickerMenu";
import { transcript } from "./history";
import { requestText, type RequestOptions } from "./requests";
import { ThreadTip } from "./ThreadTip";
import { GitReview } from "./GitReview";
import type { Chats } from "./useChats";
import "./footer.css";

type FooterProps = {
  reports: Report[]; openFinding(id: string, title: string): void;
  chats: Chats; bridge: NullwrightBridge; model: Model | undefined; request: RequestOptions;
  projectView?: ProjectView;
  addFiles(): void; attach(files: File[]): Promise<void>; newProject(): void; editProject(): void;
  children: ReactNode;
};

function FooterMenu({ label, detail = "", icon, caption, card, onOpen, children }: {
  label: string; detail?: string; icon: ReactNode; caption?: string; card?: boolean;
  onOpen?(): void; children(close: () => void): ReactNode;
}) {
  const { trigger, panel, anchor, show, close, host } = usePickerMenu(card ? "end" : "start");
  useLayoutEffect(() => {
    const menu = panel.current;
    if (anchor && menu) (menu.querySelector<HTMLElement>("input, summary") ?? menu).focus({ preventScroll: true });
  }, [anchor, panel]);

  const rect = anchor && trigger.current?.getBoundingClientRect();
  const width = Math.min(innerWidth - 32, card ? 360 : 278);
  const above = rect && rect.top >= Math.min(290, innerHeight - rect.bottom);
  const position = rect && {
    width, left: Math.max(16, Math.min(innerWidth - width - 16, card ? rect.right - width : rect.left)),
    maxHeight: Math.min(card ? 640 : 388, (above ? rect.top : innerHeight - rect.bottom) - 16),
    ...(above ? { bottom: innerHeight - rect.top + 8 } : { top: rect.bottom + 8 }),
  };
  return <>
    <ThreadTip label={label} detail={detail}>
      <button ref={trigger} className={caption ? "footerPicker" : "footerIcon"} aria-label={label}
        aria-haspopup={card ? "dialog" : "menu"} aria-expanded={!!anchor}
        onClick={() => { if (anchor) close(); else if (show()) onOpen?.(); }}>
        {icon}{caption && <><span dir="auto">{caption}</span><ChevronDown className="footerChevron"/></>}
      </button>
    </ThreadTip>
    {host && anchor && createPortal(
      <div className={"mpMenu footerMenu" + (card ? " usageCard" : "")} ref={panel} tabIndex={-1}
        role={card ? "dialog" : "menu"} aria-label={label} style={position}
        onKeyDown={event => {
          if (event.key === "Escape" || (event.key === "Tab" && !card)) close();
          else if (!card && (["ArrowUp","ArrowDown"].includes(event.key) ||
            (!(event.target instanceof HTMLInputElement) && ["Home","End"].includes(event.key))))
            moveMenuFocus(event.currentTarget, event.key, event.target as HTMLElement);
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}>{children(close)}</div>, host)}
  </>;
}

function FilterRows({ label, names, active, current, choose, files }: {
  label: string; names: string[]; active?: string; current?: string; choose(name: string): void; files?: boolean;
}) {
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const matches = term ? names.filter(name => name.toLowerCase().includes(term)) : names;
  return <>
    <label className="footerSearch"><Search/><input autoFocus={files} aria-label={label} placeholder={label} value={query}
      onChange={e => setQuery(e.target.value)} onKeyDown={e => {
        if (e.key === "Enter" && matches[0]) { e.preventDefault(); choose(matches[0]); }
      }}/></label>
    <div className="footerMatches" key={query}>
      {matches.slice(0, 200).map(name =>
        <button key={name} role={files ? "menuitem" : "menuitemradio"} aria-checked={files ? undefined : active === name}
          onClick={() => choose(name)} title={name}>
          {files ? <FileText/> : <GitBranch/>}<span dir="auto">{name}</span>
          {current === name && <small>Current</small>}{active === name && <Check/>}
        </button>)}
      {!matches.length && <p>{files ? "No matching text files" : "No matching branches"}</p>}
      {matches.length > 200 && <p>Showing 200 of {matches.length}. Type to narrow the list.</p>}
    </div>
  </>;
}

function BranchFiles({ source, bridge, attach, close }: {
  source: BranchSource; bridge: NullwrightBridge; attach: FooterProps["attach"]; close(): void;
}) {
  const [paths, setPaths] = useState<string[]>();
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    let active = true;
    mounted.current = true;
    void bridge.branchFiles(source).then(list => { if (active) setPaths(list); })
      .catch(() => { if (active) setError("Couldn’t list files on this branch. Choose a branch again."); });
    return () => { mounted.current = false; active = false; };
  }, [source.scope, source.folderId, source.branch, bridge]);
  async function choose(name: string) {
    if (reading) return;
    setReading(true);
    try {
      const content = await bridge.branchFile(source, name);
      if (!mounted.current) return;
      close();
      await attach([new File([content], source.branch + ":" + name, { type: "text/plain" })]);
    } catch {
      setError("Couldn’t attach this file. Choose a UTF-8 text file under 48 KB.");
      setReading(false);
    }
  }
  return <>
    <hr/><h3>From {source.branch}</h3>
    {error && <p role="alert">{error}</p>}
    {reading ? <p>Opening file…</p> : paths ? <FilterRows label="Search files" names={paths} files choose={choose}/>
      : !error && <p>Loading files…</p>}
  </>;
}

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 6 });
const usd = (value: number) => value > 0 && value < 0.000001 ? "<$0.000001" : currency.format(value);

function SessionCost({ chats }: Pick<FooterProps, "chats">) {
  const bill = sessionCost(chats.thread?.turns ?? []);
  const priced = bill.priced + bill.estimates + bill.free;
  const amount = priced ? (bill.estimates ? "≈ " : "") + usd(bill.total) :
    bill.plans ? "Subscription" : bill.unknown ? "—" : bill.pending ? "Pending" : usd(0);
  return <section className="sessionCost">
    <header><strong>Total session cost</strong><span>{amount}</span></header>
    <dl>
      {!!bill.priced && <><dt>Provider reported</dt><dd>{usd(bill.reported)}</dd></>}
      {!!bill.estimates && <><dt>Estimated from token rates</dt><dd>{usd(bill.estimated)}</dd></>}
      {!!bill.free && <><dt>Sponsored requests</dt><dd>{bill.free}</dd></>}
      {!!bill.plans && <><dt>Subscription requests</dt><dd>{bill.plans}</dd></>}
      {!!bill.equivalents && <><dt>Claude API equivalent</dt><dd>≈ {usd(bill.equivalent)}</dd></>}
      {!!bill.inputTokens && <><dt>Input tokens reported</dt><dd>{bill.inputTokens.toLocaleString()}</dd></>}
      {!!bill.cacheInput && <><dt>Cached by the provider</dt>
        <dd>{Math.round(bill.cachedTokens / bill.cacheInput * 100)}% · {bill.cachedTokens.toLocaleString()}</dd></>}
    </dl>
    {!!bill.equivalents && <p>Claude’s estimate is shown separately from metered charges.</p>}
    {!!bill.pending && <p>Updates when the current reply finishes.</p>}
  </section>;
}

function FindingMeter({ chats, reports, openFinding }: Pick<FooterProps, "chats" | "reports" | "openFinding">) {
  const [onlyThread, setOnlyThread] = useState(false);
  const scope = onlyThread ? "This chat" : chats.project?.name || "Chat + reports";
  const rows = useFindingRows(chats.thread, reports);
  const scoped = rows.filter(({ report }) => !report || (onlyThread ? report.threadId === chats.currentId :
    !chats.projectId || chats.projectId === report.projectId));
  const included = scoped.filter(row => row.validation !== "Rejected");
  const rejected = scoped.filter(row => row.validation === "Rejected");
  const verified = included.filter(r => r.validation === "Validated").length;
  const levels = [...severities, "Unrated"].map(level => ({
    level, rows: included.filter(r => r.level === level),
  }));
  const detail = levels.filter(({rows}) => rows.length).map(({level, rows}) => rows.length + " " + level).join(" · ");
  if (rejected.length) levels.push({ level: "Rejected", rows: rejected });
  // The icon takes the color of the most severe finding. Unrated findings keep the default color.
  const top = severities.find(level => included.some(r => r.level === level));
  const icon = <span className="findingIcon" data-tone={top}><Bug/>{included.length > 0 && <span className="findingCount">{included.length}</span>}</span>;
  return <FooterMenu card icon={icon} label={"Bugs found · " + included.length} detail={detail || "No findings recorded"}>
    {close => <section className="findingMeter">
      <header><strong>Bugs found</strong><span aria-live="polite">{included.length} total</span></header>
      <div className="usageBar" aria-hidden>
        {levels.map(({level, rows}) => rows.length > 0 &&
          <i key={level} data-tone={level} style={{ flexGrow: rows.length }}/>)}
      </div>
      <div className="findingScope">
        <button aria-pressed={!onlyThread} onClick={() => setOnlyThread(false)}>{chats.project ? "Chat + project" : "Chat + reports"}</button>
        <button aria-pressed={onlyThread} onClick={() => setOnlyThread(true)}>This chat</button>
      </div>
      <p>{scope} · {verified} validated · {included.length - verified} pending</p>
      {levels.map(({level, rows}) => (level !== "Unrated" || rows.length > 0) && <details key={level} className="severityGroup">
        <summary aria-label={rows.length + " " + level} aria-disabled={!rows.length}
          onClick={event => { if (!rows.length) event.preventDefault(); }}>
          <i data-tone={level}/>{level}<span>{rows.length}</span>{!!rows.length && <ChevronRight/>}
        </summary>
        {rows.map(r => <button key={r.id} title={r.title} onClick={() => { close(); openFinding(r.id, r.title); }}>
          <span dir="auto">{r.title}</span><small>{r.streaming ? "Live" : r.validation}</small><ChevronRight/>
        </button>)}
      </details>)}
      <hr/><p>Select text in a message and choose “Add to Bugs found”. Open an entry to change severity or status.</p>
    </section>}
  </FooterMenu>;
}

function ContextMeter({ projectView, chats, request, model }: Pick<FooterProps, "chats" | "request" | "model" | "projectView">) {
  const { thread, draft, project } = chats;
  const text = draft.trim();
  let prompt = text;
  let truncated = false;
  try { prompt = requestText(text, request); } catch { truncated = true; }
  const lines = !thread ? [] : projectView ? projectTranscript(thread, prompt, model?.context, thread.cleanSlate ? undefined : project).messages : transcript(thread, prompt);
  const history = lines.slice(0, -1).reduce((n, line) => n + line.content.length, 0);
  const memory = project?.notes.length ?? 0;
  const used = history + prompt.length;
  const tokens = Math.ceil((used + memory) / 4);
  const capacity = model?.context;
  const fraction = Math.min(1, capacity ? tokens / capacity : used / contextLimit);
  const percent = fraction > 0 && fraction < .01 ? "<1%" : Math.floor(fraction * 100) + "%";
  const budget = used.toLocaleString() + " / " + contextLimit.toLocaleString() + " characters";
  const estimate = tokens.toLocaleString() + (capacity ? " / " + capacity.toLocaleString() : "") + " tokens";
  const summary = capacity ? "Estimated input · " + estimate : budget;
  return <FooterMenu card label={"Context " + percent + " used"} detail={summary} icon={
    <svg className="contextRing" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" opacity=".24"/>
      <circle cx="8" cy="8" r="6.5" pathLength="100" strokeDasharray={fraction * 100 + " 100"} transform="rotate(-90 8 8)"
        stroke={fraction >= .95 ? "var(--danger)" : fraction >= .8 ? "light-dark(#ab6500,#f5b869)" : "currentColor"}/>
    </svg>}>
    {() => <>
      <header><strong>Context window</strong><span>{percent} used</span></header>
      <div className="usageBar"><i style={{width: fraction * 100 + "%"}}/></div>
      <p>{summary}</p>
      <details open>
        <summary>Message breakdown{capacity ? " · characters" : ""}</summary>
        <dl>
          <dt>Conversation history</dt><dd>{history.toLocaleString()}</dd>
          <dt>Draft and attachments</dt><dd>{text.length.toLocaleString()}</dd>
          {prompt.length > text.length && <><dt>Instructions and sources</dt><dd>{(prompt.length - text.length).toLocaleString()}</dd></>}
          <dt>Remaining in local budget</dt><dd>{Math.max(0, contextLimit - used).toLocaleString()}</dd>
          {memory > 0 && <><dt>Project memory (separate)</dt><dd>{memory.toLocaleString()}</dd></>}
        </dl>
      </details>
      <hr/>
      <SessionCost chats={chats}/>
      <hr/>
      <p>{capacity ? "Local budget · " + budget : "Estimated input · " + estimate}</p>
      {truncated && <p role="alert">The message exceeds the limit. Extra instructions and sources are excluded here.</p>}
    </>}
  </FooterMenu>;
}

export function ComposerFooter({ projectView, chats, bridge, model, request, reports, openFinding, attach, addFiles, newProject, editProject, children }: FooterProps) {
  const { t } = useI18n();
  const { project, projectId, currentId } = chats;
  const scope = projectId ? "project-" + projectId : "thread-" + currentId;
  const key = "nullwright:branch:" + currentId;
  const [folder, setFolder] = useState<ChatFolder>();
  const [history, setHistory] = useState<BranchSource>();
  const [saved, setSaved] = useState(() => localStorage.getItem(key));
  const [error, setError] = useState("");
  const revision = useRef(0);
  function refresh(action?: "choose" | "forget") {
    const id = ++revision.current;
    void bridge.chatFolder(scope, action).then(result => {
      if (revision.current === id) { setFolder(result); setError(""); }
    }).catch(() => { if (revision.current === id) setError("Couldn’t load the folder. Choose it again."); });
  }
  useEffect(() => {
    if (currentId && chats.ready) refresh();
    return () => { revision.current++; };
  }, [scope, chats.ready]);
  const branch = folder?.branches.find(name => saved === folder.id + ":" + name)
    ?? folder?.branches.find(name => name === folder.current);
  const name = project?.name ?? folder?.name ?? t("chat.noProject");
  return <>
    <div className="composerFooter">
      <FooterMenu label={"Project · " + name} detail={folder?.path ?? "Select a project or folder"} caption={name} icon={<Folder/>}>
        {close => <>
          <h3>Project</h3>
          {projectView ? <>
            <button role="menuitem" onClick={() => { close(); projectView.settings("General"); }}><Folder/>{name}</button>
            <button role="menuitem" onClick={() => { close(); projectView.settings("Usage"); }}>Usage</button>
          </> : <>
            <button role="menuitemradio" aria-checked={!projectId} onClick={() => { close(); chats.chooseProject(""); }}>
              <Folder/><span>{t("chat.noProject")}</span>{!projectId && <Check/>}</button>
            {chats.projects.map(p => <button role="menuitemradio" key={p.id} aria-checked={p.id === projectId}
              onClick={() => { close(); chats.chooseProject(p.id); }}><Folder/><span>{p.name}</span>{p.id === projectId && <Check/>}</button>)}
            <button role="menuitem" onClick={() => { close(); newProject(); }}><FolderPlus/>{t("nav.newProject")}</button>
          </>}
          {project && <button role="menuitem" onClick={() => { close(); editProject(); }}><Pencil/>{t("chat.editMemory")}</button>}
          <hr/><h3>{project ? "Project folder" : "Conversation folder"}</h3>
          {folder && <p dir="auto">{folder.path}</p>}
          <p>{!folder ? "Choose a folder to let agents work in it like a coding agent: read and edit files and run commands, with your approval."
            : folder.agents ? "Agents read files and run read-only commands here without asking. Edits and other commands ask first, as set by the chat's mode; anything outside the folder always asks."
            : folder.issue?.startsWith("Folder unavailable") ? folder.issue
            : "Agents can't work in this folder yet. Choose it again to let them."}</p>
          <button role="menuitem" onClick={() => { close(); refresh("choose"); }}><FolderOpen/>Choose a folder…</button>
          {folder && <button role="menuitem" onClick={() => { close(); refresh("forget"); }}><Unlink/>Unlink folder</button>}
        </>}
      </FooterMenu>
      <FooterMenu label={branch ? "Branch · " + branch : "Select branch"} caption={branch ?? "Select branch"} icon={<GitBranch/>}
        detail={folder?.issue ?? (folder ? "Browse files without switching your checkout" : "Choose a Git folder")}
        onOpen={() => { if (folder) refresh(); }}>
        {close => folder?.branches.length ? <>
          <FilterRows label="Search branches" names={folder.branches} active={branch ?? ""} current={folder.current ?? ""}
            choose={value => {
              const next = folder.id + ":" + value;
              setSaved(next);
              try { localStorage.setItem(key, next); } catch { setError("Couldn’t remember the selected branch."); }
              close();
            }}/>
          <hr/>
          {branch && <button role="menuitem" onClick={() => { close(); setHistory({ scope, folderId: folder.id, branch }); }}>
            <GitBranch/>View recent commits</button>}
          <p>Choose a branch to browse committed files. Your checkout stays unchanged.</p>
        </> : <>
          <p>{folder?.issue ?? "Choose a Git folder to browse branches."}</p>
          <button role="menuitem" onClick={() => { close(); refresh("choose"); }}><FolderOpen/>Choose a folder…</button>
        </>}
      </FooterMenu>
      <FooterMenu icon={<Paperclip/>} label={t("chat.addFiles")} detail="Markdown and plain text">
        {close => <>
          <button role="menuitem" onClick={() => { close(); addFiles(); }}><FileText/>Choose files…</button>
          {folder && branch && <BranchFiles key={folder.id + branch} source={{ scope, folderId: folder.id, branch }}
            bridge={bridge} close={close} attach={attach}/>}
        </>}
      </FooterMenu>
      {children}
      <FindingMeter chats={chats} reports={reports} openFinding={openFinding}/>
      <ContextMeter projectView={projectView} chats={chats} request={request} model={model}/>
    </div>
    {history && <GitReview source={history} bridge={bridge} close={() => setHistory(undefined)}/>}
    {error && <p role="alert">{error}</p>}
  </>;
}
