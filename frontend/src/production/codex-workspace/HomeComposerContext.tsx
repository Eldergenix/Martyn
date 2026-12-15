import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { ComposerContextEntry, ComposerContextProvider, ComposerContextSection } from "../../recovered/features/conversation/workspace/composer-context-provider";
import type { PromptEditorProviders } from "../../recovered/features/conversation/workspace/rich-text-editor";
import { SandPopover, SandTooltip } from "../../recovered/ui/sand-floating-primitives";
import { CodexIcon } from "./CodexIcon";
import { ConnectorLogo } from "./ConnectorLogo";
import { CursorIcon, type CursorIconName } from "./CursorIcon";
import "./home-composer-context.css";

export interface HomeComposerContextProps {
  providers?: PromptEditorProviders;
  leading?: ReactNode;
  disabled?: boolean;
  showSuggestions?: boolean;
  scopeKey?: string;
  onSelectContext(entry: ComposerContextEntry): void;
  onSuggestion(prompt: string, context?: ComposerContextEntry): void;
  onOpenFiles?(): void;
  onOpenPlugins?(): void;
  onOpenComputer?(): void;
}

type ContextPanel = "files" | "plugins";
interface Starter {
  key: string;
  label: string;
  prompt: string;
  entry?: ComposerContextEntry;
  toolkit?: string;
  icon?: CursorIconName;
}
interface SearchResult {
  provider: ComposerContextProvider;
  scopeKey?: string;
  query: string;
  revision: number;
  panel: ContextPanel;
  sections: readonly ComposerContextSection[];
  loading: boolean;
  error?: string;
}

const FILE_CATEGORIES = new Set(["files", "pages", "artifacts", "sites"]);
const PLUGIN_CATEGORIES = new Set(["apps", "skills"]);
const APP_STARTERS = [
  { toolkit: "gmail", match: /gmail/, label: "Find emails I can unsubscribe from", prompt: "Find newsletter subscriptions in my email and summarize the unsubscribe options." },
  { toolkit: "googledrive", match: /googledrive|gdrive/, label: "Find the latest project docs and summarize them", prompt: "Find the latest documents related to this project and summarize their key points and open questions." },
  { toolkit: "github", match: /github/, label: "Summarize recent activity on my repos and pull requests", prompt: "Summarize recent activity on my repositories and pull requests, including open review requests." },
  { toolkit: "googledocs", match: /googledocs/, label: "Catch me up on my recent documents", prompt: "Find my recent documents and summarize their key points and open questions." },
  { toolkit: "notion", match: /notion/, label: "Summarize project notes and open tasks", prompt: "Review my recent project notes and summarize open tasks, decisions, and questions." },
  { toolkit: "googlecalendar", match: /googlecalendar|gcalendar/, label: "Help me prepare for upcoming meetings", prompt: "Review my upcoming meetings and suggest what I should prepare for each one." },
  { toolkit: "slack", match: /slack/, label: "Catch me up on recent project discussions", prompt: "Summarize recent project discussions, decisions, and unanswered questions." },
] as const;

function connectedApp(entry: ComposerContextEntry): boolean {
  if (entry.category !== "apps" || entry.insert.type !== "app") return false;
  return ("providerId" in entry.insert && entry.insert.providerId === "praxa-connected-account")
    || entry.detail?.trim().toLocaleLowerCase() === "connected";
}

function appIdentity(entry: ComposerContextEntry): string {
  if (entry.insert.type === "app" && "accountToolkit" in entry.insert) return entry.insert.accountToolkit.toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
  return [entry.label, ...(entry.searchTerms ?? [])].join(" ").toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
}

function unavailableApp(entry: ComposerContextEntry): boolean {
  return entry.category === "apps" && /^(needs auth|error|connecting|disconnected|disabled)$/i.test(entry.detail?.trim() ?? "");
}

function buildStarters(sections: readonly ComposerContextSection[]): Starter[] {
  const entries = sections.flatMap(section => section.entries);
  const apps = entries.filter(connectedApp);
  const result: Starter[] = [];
  for (const starter of APP_STARTERS) {
    const entry = apps.find(candidate => starter.match.test(appIdentity(candidate)));
    if (entry) result.push({ ...starter, key: starter.toolkit, entry });
    if (result.length === 3) return result;
  }
  const page = entries.find(entry => entry.category === "pages");
  if (page) result.push({ key: page.key, entry: page, label: `Summarize ${page.label}`, prompt: "Summarize this page and identify its main ideas, open questions, and useful next steps.", icon: "file-text" });
  const general: Starter[] = [
    { key: "project-plan", label: "Turn an idea into a clear plan", prompt: "Help me turn an idea into a clear plan. Start by asking what I want to accomplish.", icon: "book-open" },
    { key: "project-review", label: "Review this project and suggest the next steps", prompt: "Review the available project context and suggest the most useful next steps.", icon: "folder" },
    { key: "project-explain", label: "Explain how this project is organized", prompt: "Review the available project context and explain how the project is organized.", icon: "file-text" },
  ];
  return [...result, ...general].slice(0, 3);
}

function EntryIcon({ entry }: { entry: ComposerContextEntry }) {
  if (entry.category === "apps") {
    const identity = appIdentity(entry);
    const toolkit = APP_STARTERS.find(starter => starter.match.test(identity))?.toolkit
      ?? (entry.insert.type === "app" && "accountToolkit" in entry.insert ? entry.insert.accountToolkit : entry.label.toLocaleLowerCase().replace(/[^a-z0-9_-]/g, ""));
    return <ConnectorLogo toolkit={toolkit} name={entry.label} iconUrl={entry.iconUrl} />;
  }
  if (entry.category === "sites") return <CodexIcon name="studio" size={16} />;
  return <CursorIcon name={entry.category === "skills" ? "book-open" : entry.icon === "folder" ? "folder" : "file-text"} size={16} />;
}

function matchingSections(sections: readonly ComposerContextSection[], panel: ContextPanel, query: string): ComposerContextSection[] {
  const categories = panel === "files" ? FILE_CATEGORIES : PLUGIN_CATEGORIES;
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return sections.filter(section => categories.has(section.category)).map(section => ({
    ...section,
    entries: section.queryMatchMode === "source-ranked" || words.length === 0 ? section.entries : section.entries.filter(entry => {
      const searchable = [entry.label, entry.detail ?? "", ...(entry.searchTerms ?? [])].join(" ").toLocaleLowerCase();
      return words.every(word => searchable.includes(word));
    }),
  }));
}

/** Context comes from the same scoped providers as @ mentions. This surface
 * only prepares an editable draft; the normal composer owns submission. */
export function HomeComposerContext({ providers, leading, disabled = false, showSuggestions = true, scopeKey, onSelectContext, onSuggestion, onOpenFiles, onOpenPlugins, onOpenComputer }: HomeComposerContextProps) {
  const provider = providers?.context;
  const [panel, setPanel] = useState<ContextPanel | null>(null);
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState<SearchResult | null>(null);
  const filesTrigger = useRef<HTMLButtonElement>(null);
  const pluginsTrigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const panelElement = useRef<HTMLDivElement>(null);
  const listId = useId();
  useEffect(() => provider?.subscribe(() => setRevision(value => value + 1)), [provider, scopeKey]);
  useEffect(() => { setPanel(null); setQuery(""); setSearch(null); }, [provider, scopeKey]);
  useEffect(() => { if (disabled) setPanel(null); }, [disabled]);
  useEffect(() => { if (panel) searchInput.current?.focus({ preventScroll: true }); }, [panel]);

  const localSections = useMemo(() => provider?.getSections(query) ?? [], [provider, scopeKey, query, revision]);
  const starters = useMemo(() => buildStarters(provider?.getSections("") ?? []), [provider, scopeKey, revision]);
  useEffect(() => {
    if (!panel || !provider) return;
    const controller = new AbortController();
    const context = { provider, scopeKey, query, revision, panel };
    const searchable = provider.getSearchSections?.();
    const relevantSearch = searchable == null || matchingSections(searchable, panel, "").length > 0;
    if (!relevantSearch || (panel === "plugins" && !provider.searchSections)) { setSearch(null); return () => controller.abort(); }
    setSearch({ ...context, sections: [], loading: true });
    const timer = setTimeout(() => {
      const pending = Promise.resolve().then(() => provider.searchSections ? provider.searchSections(query, controller.signal)
        : provider.searchFiles(query, controller.signal).then(entries => [{ id: "files", category: "files" as const, title: "Files", entries }]));
      void pending.then(sections => {
        if (!controller.signal.aborted) setSearch({ ...context, sections, loading: false });
      }, () => {
        if (!controller.signal.aborted) setSearch({ ...context, sections: [], loading: false, error: `Unable to search ${panel}. Try again.` });
      });
    }, query.trim() ? 100 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [provider, scopeKey, query, revision, panel]);

  const currentSearch = search && search.provider === provider && search.scopeKey === scopeKey && search.query === query && search.revision === revision && search.panel === panel ? search : null;
  const sections = panel ? matchingSections([...localSections, ...(currentSearch?.sections ?? [])], panel, query) : [];
  const entries = [...new Map(sections.flatMap(section => section.entries).map(entry => [entry.key, entry])).values()].slice(0, query.trim() ? 30 : 8);
  const loading = currentSearch?.loading || sections.some(section => section.isLoading);
  const searchError = currentSearch?.error ?? sections.find(section => section.emptyState?.startsWith("Unable"))?.emptyState;
  const emptyMessage = searchError
    ?? (!provider ? "Context is unavailable for this chat." : query.trim() ? `No ${panel === "files" ? "files" : "plugins"} found.`
      : panel === "files" ? "Type to search your files, or browse all." : "Connect a plugin to use it in this chat.");

  const close = (restoreFocus = false) => {
    if (restoreFocus) (panel === "files" ? filesTrigger : pluginsTrigger).current?.focus({ preventScroll: true });
    setPanel(null);
  };
  const select = (entry: ComposerContextEntry) => {
    if (disabled || unavailableApp(entry)) return;
    provider?.recordRecent(entry);
    close();
    onSelectContext(entry);
  };
  const changeOpen = (kind: ContextPanel, open: boolean) => {
    if (open) { setQuery(""); setPanel(kind); }
    else setPanel(current => current === kind ? null : current);
  };
  const navigate = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") { event.preventDefault(); close(true); return; }
    if (event.key === "Tab") { close(true); return; }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const buttons = Array.from(panelElement.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
      if (!buttons.length) return;
      const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = current < 0 ? (event.key === "ArrowDown" ? 0 : buttons.length - 1) : (current + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    } else if (event.key === "Enter" && event.target === searchInput.current) {
      event.preventDefault();
      const first = entries.find(entry => !unavailableApp(entry));
      if (first) select(first);
    }
  };
  const content = (kind: ContextPanel) => <div ref={panelElement} onKeyDown={navigate}>
    <label className="cw-home-context__search"><CodexIcon name="search" size={14} />
      <input ref={searchInput} type="search" autoComplete="off" spellCheck={false} placeholder={kind === "files" ? "Search Space files…" : "Search plugins…"} aria-label={kind === "files" ? "Search Space files" : "Search plugins"} aria-controls={listId} value={query} onChange={event => setQuery(event.currentTarget.value)} />
    </label>
    <div className="cw-home-context__results" id={listId} role="group" aria-label={kind === "files" ? "Space files" : "Plugins"}>
      {entries.map(entry => <button key={entry.key} type="button" className="ui-menu__row cw-home-context__entry" disabled={disabled || unavailableApp(entry)} title={[entry.label, entry.detail, entry.provenance].filter(Boolean).join(" · ")} onClick={() => select(entry)}>
        <EntryIcon entry={entry} /><span>{entry.label}</span>
        {unavailableApp(entry) && <small>{entry.detail}</small>}
      </button>)}
      {loading && <p className="cw-home-context__state" role="status">Loading {kind === "files" ? "files" : "plugins"}…</p>}
      {!loading && entries.length === 0 && <p className="cw-home-context__state" role="status">{emptyMessage}</p>}
      {!loading && entries.length > 0 && searchError && <p className="cw-home-context__state" role="status">{searchError}</p>}
    </div>
    {(kind === "files" ? onOpenFiles : onOpenPlugins) && <div className="cw-home-context__browse">
      <button type="button" className="ui-menu__row cw-home-context__entry" onClick={() => { close(); (kind === "files" ? onOpenFiles : onOpenPlugins)?.(); }} disabled={disabled}>
        <CodexIcon name={kind === "files" ? "space" : "plugins"} size={16} /><span>{kind === "files" ? "Browse all" : "Connect plugins"}</span><CursorIcon name={kind === "files" ? "arrow-right-up" : "chevron-right"} size={14} />
      </button>
    </div>}
  </div>;

  return <div className="cw-home-context">
    <div className="cw-home-context__bar" aria-label="Chat workspace context">
      {leading && <div className="cw-home-context__leading">{leading}</div>}
      {(["files", "plugins"] as const).map(kind => <SandPopover key={kind} open={panel === kind} onOpenChange={open => changeOpen(kind, open)} placement="top-start" offset={4} returnFocus={false} ariaLabel={kind === "files" ? "Space files" : "Plugins"} contentClassName={`cw-home-context__popover cw-home-context__popover--${kind}`} content={content(kind)}>
        <button ref={kind === "files" ? filesTrigger : pluginsTrigger} type="button" className="codex-home__action cw-home-context__action" disabled={disabled} onKeyDown={event => { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); changeOpen(kind, true); } }}>
          <CodexIcon name={kind === "files" ? "space" : "plugins"} size={16} /><span>{kind === "files" ? "Files" : "Plugins"}</span>
        </button>
      </SandPopover>)}
      {onOpenComputer && <SandTooltip content="Open computer" placement="top"><button type="button" className="codex-home__action cw-home-context__computer" aria-label="Open computer" disabled={disabled} onClick={onOpenComputer}><CursorIcon name="device-desktop" size={16} /></button></SandTooltip>}
    </div>
    {showSuggestions && <div className="cw-home-context__suggestions" aria-label="Suggested tasks">
      {starters.map(starter => <button key={starter.key} type="button" className="cw-home-context__suggestion" disabled={disabled} onClick={() => { if (starter.entry) provider?.recordRecent(starter.entry); onSuggestion(starter.prompt, starter.entry); }}>
        {starter.toolkit ? <ConnectorLogo toolkit={starter.toolkit} name={starter.entry?.label ?? starter.toolkit} iconUrl={starter.entry?.iconUrl} /> : <CursorIcon name={starter.icon ?? "file-text"} size={16} />}<span>{starter.label}</span>
      </button>)}
    </div>}
  </div>;
}
