import { Sandboxes } from "./Sandboxes";
import { VoiceSettings } from "./chat/VoiceSettings";
import { ProviderLogo } from "./ProviderLogo";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ChevronRight, LockKeyhole, Search, Settings as Gear, UserRound, Radar, KeyRound, Cloud, Container, Monitor, Moon, Sun, RefreshCw, Check, X, Boxes, BookOpen, Plug, Puzzle, Mic, MessageCircle, Languages, ShieldCheck } from "lucide-react";
import type { ApprovalGrant } from "../../../source/shared/agentControl";
import { locales, systemLocale, useI18n } from "./i18n";
import { managedGlimmer, names, type Account, type Cloud as CloudId, type Connection, type Model, type NullwrightBridge } from "../../../source/shared/nullwright";
import { message } from "./reports";

import { supportsLogin, useProviderLogin } from "./models/useProviderLogin";
import type { HubControls } from "./models/HubInstaller";
import { Deployments } from "./models/Deployments";
import { ModelLibrary, includeForChat } from "./models/ModelLibrary";
import { LocalModels } from "./models/LocalModels";
import { useChatSettings } from "./chat/chatSettings";
import { LearningSettings } from "./Learning";
import type { ChatSettings as ChatSettingsValue } from "../../../source/shared/chatSettings";
import { Extensions } from "./extensions/Extensions";
import { Monitors } from "./Monitors";
import "./appSettings.css";

const sections = [
  ["general", "General", Gear, "preferences appearance accessibility"],
  ["account", "Account", UserRound, "profile username photo avatar sign in log out email cloud workspace subscription billing plan credits"],
  ["privacy", "Privacy", LockKeyhole, "private mode local requests preview"],
  ["chat", "settings.chat", MessageCircle, "activity suggestions memory learning Glimmer"],
  ["permissions", "settings.permissions", ShieldCheck, "approvals grants always allow"],
  ["connectors", "settings.connectors", Plug, "MCP tools"],
  ["plugins", "settings.plugins", Puzzle, "extensions"],
  ["skills", "settings.skills", BookOpen, "library"],
  ["providers", "settings.providers", KeyRound, "API keys subscriptions local models"],
  ["models", "settings.models", Boxes, "picker catalog hugging face"],
  ["deployments", "settings.deployments", Cloud, "dedicated endpoints"],
  ["sandboxes", "settings.sandboxes", Container, "environment"],
  ["monitors", "settings.monitors", Radar, "schedule"],
  ["voice", "settings.voice", Mic, "dictation microphone"],
] as const;
export type SettingsSection = (typeof sections)[number][0] | "appearance" | "language";
export type Theme = "system" | "light" | "dark";
type Props = {
  account: ReactNode;
  hub: HubControls["hub"];
  bridge: NullwrightBridge; sponsored: Model[]; connections: Connection[]; theme: Theme; changeTheme: (theme: Theme) => void;
  section: SettingsSection; step: (s: SettingsSection) => void; attach: (text:string) => void;
  choose: (id: string) => void; back: () => void; update: (next: Connection) => void; loading: boolean;
};
type Destination = { section: SettingsSection; title: string; keywords?: string; target?: string };

function SettingsSearch({ destinations, open }: { destinations: Destination[]; open: (item: Destination) => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const term = query.toLocaleLowerCase().trim();
  const words = term.split(/\s+/);
  const matches = term ? destinations.filter(item => {
    const text = (item.title + " " + (item.keywords ?? "")).toLocaleLowerCase();
    return words.every(word => text.includes(word));
  }).sort((a, b) => Number(b.title.toLocaleLowerCase().startsWith(term)) - Number(a.title.toLocaleLowerCase().startsWith(term))) : [];
  const selected = Math.min(index, matches.length - 1);
  useLayoutEffect(() => {
    list.current?.children[selected]?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  function change(next: string) { setIndex(0); setQuery(next); }
  function choose(item: Destination) { change(""); open(item); }
  return <div className="settingsSearch" onBlur={e => {
    if (!e.currentTarget.contains(e.relatedTarget)) change("");
  }}>
    <label><Search/>
      <input ref={input} type="text" dir="auto" role="combobox" placeholder="Search" autoComplete="off" aria-label="Search settings"
        value={query} aria-autocomplete="list" aria-expanded={!!query.trim()} aria-controls={query.trim() ? listId : undefined}
        aria-activedescendant={selected >= 0 ? listId + selected : undefined}
        onChange={e => change(e.target.value)} onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape" && query) change("");
          else if (e.key === "Enter" && matches[selected]) choose(matches[selected]);
          else if (matches.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            setIndex((selected + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
          } else return;
          e.preventDefault();
          e.stopPropagation();
        }}/>
      {query && <button type="button" aria-label="Clear search" onClick={() => { change(""); input.current?.focus(); }}><X/></button>}
    </label>
    {query.trim() && <div className="settingsResults" role="listbox" aria-label="Search results" ref={list} id={listId}>
      {!matches.length && <p role="status">No matching settings</p>}
      {matches.map((item, i) => <button type="button" tabIndex={-1} role="option" id={listId + i} key={item.section + item.title}
        aria-selected={i === selected} onPointerDown={e => e.preventDefault()} onPointerMove={() => setIndex(i)} onClick={() => choose(item)}>
        <span>{item.title}</span><ChevronRight/>
      </button>)}
    </div>}
  </div>;
}

export function Settings(props: Props) {
  const [deployRepo, setDeployRepo] = useState("");
  const { t } = useI18n();
  const { section } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const pane = useRef<HTMLElement>(null);
  const outside = useRef(false);
  const [onList, setOnList] = useState(section === "general");
  const active = section === "appearance" || section === "language" ? "general" : section;
  const pages = sections.filter(([id]) => id !== "voice" || props.bridge.dictationAvailable)
    .map(([section, label, Icon, keywords]) => ({
      section, Icon, keywords, title: label === "General" || label === "Account" || label === "Privacy" ? label : t(label),
    }));
  const destinations: Destination[] = [
    ...pages,
    { section: "appearance", title: t("settings.appearance"), keywords: "display" },
    { section: "appearance", title: t("appearance.theme"), keywords: "system dark light mode color scheme", target: "theme" },
    { section: "appearance", title: "Interface font", keywords: "typeface", target: "interface" },
    { section: "appearance", title: "Response font", keywords: "chat font", target: "response" },
    { section: "language", title: t("language.title"), keywords: "locale translation" },
    { section: "general", title: "Motion", keywords: "reduced animations accessibility", target: "motion" },
    { section: "general", title: "Contrast", keywords: "increased accessibility", target: "contrast" },
    { section: "privacy", title: "Private mode", target: "private" },
    { section: "privacy", title: "Preview requests", target: "preview" },
    { section: "chat", title: t("chatSettings.fullActivity"), target: "activity" },
    { section: "chat", title: t("chatSettings.suggestions"), target: "suggestions" },
    ...Array.from(new Set(props.connections.filter(c => c.account !== managedGlimmer).map(c => c.provider)), provider =>
      ({ section: "providers" as const, title: names[provider], target: provider })),
  ];
  function search() { return dialog.current?.querySelector<HTMLInputElement>(".settingsSearch input"); }
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    if (search()?.offsetWidth && window.innerWidth >= 768) search()?.focus({ preventScroll: true });
    return () => element.close();
  }, []);
  function reveal(item: Destination) {
    const node = pane.current;
    if (!node) return;
    const key = item.target ?? item.section;
    const target = node.querySelector<HTMLElement>(key === "local" ? ".localModels" : '[data-setting="' + CSS.escape(key) + '"]');
    if (!target) { node.scrollTop = 0; return; }
    target.scrollIntoView({ block: "center" });
    target.querySelector<HTMLElement>("button, input, select")?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (section === "language") reveal({ section, title: "" });
    else if (pane.current) pane.current.scrollTop = 0;
  }, [section]);
  function open(item: Destination) {
    setDeployRepo("");
    setOnList(false);
    props.step(item.section);
    requestAnimationFrame(() => {
      reveal(item);
      if (document.activeElement === search() || window.innerWidth < 768) pane.current?.focus({ preventScroll: true });
    });
  }
  function showList() {
    setOnList(true);
    requestAnimationFrame(() => search()?.focus());
  }
  function backdrop(e: { clientX: number; clientY: number }) {
    const box = dialog.current!.getBoundingClientRect();
    return e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom;
  }
  const providers = props.connections.filter(c => c.account !== managedGlimmer);
  const local = props.connections.find(c => c.provider === "local");
  const controls: HubControls = {
    hub: props.hub, installed: local?.models ?? [],
    deploy: repo => { setDeployRepo(repo); props.step("deployments"); },
    choose: model => { includeForChat(model); props.choose(model.id); },
  };
  // Keep the Add endpoint row even for a saved single-server configuration.
  if (providers.some(c => c.provider === "custom" && !c.account && c.connected)) {
    providers.push({ provider: "custom", connected: false, models: [], detail: "Add another OpenAI-compatible server" });
  }
  // Model filters and ranking tips portal to their nearest .nw. Keep that host in the modal.
  return <dialog className="nw settings appSettings" ref={dialog} aria-label={t("settings.title")} data-list={onList}
    onCancel={e => {
      if (e.target !== e.currentTarget) return;
      e.preventDefault();
      if (!onList && window.innerWidth < 768) showList(); else props.back();
    }}
    onPointerDown={e => { outside.current = e.target === e.currentTarget && backdrop(e); }}
    onClick={e => { if (outside.current && e.target === e.currentTarget && backdrop(e)) props.back(); }}
    onKeyDown={e => {
      if (e.defaultPrevented || e.nativeEvent.isComposing || (e.target as HTMLElement).closest("dialog") !== dialog.current) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        if (window.innerWidth < 768) showList(); else search()?.select();
      }
    }}>
    <header className="settingsTop">
      {!onList && <button className="icon settingsReturn" aria-label="Back to Settings" onClick={showList}><ArrowLeft/></button>}
      <h2>{t("settings.title")}</h2>
      <button type="button" className="icon" aria-label="Close" onClick={props.back}><X/></button>
    </header>
    <nav className="settingsNav" aria-label={t("settings.title")}>
      <SettingsSearch destinations={destinations} open={open}/>
      <div className="settingsLinks">
        {pages.map(item => <div key={item.section}>
          {(item.section === "providers" || item.section === "connectors") && <hr/>}
          <button type="button" aria-current={active === item.section ? "page" : undefined} onClick={() => open(item)}>
            <item.Icon/><span>{item.title}</span><ChevronRight className="settingsNext"/>
          </button>
        </div>)}
      </div>
    </nav>
    <section className="settingsPage" ref={pane} tabIndex={-1} aria-label={pages.find(item => item.section === active)?.title}>
      <div className="settingsColumn" key={active}>
      {active === "general" ? <GeneralSettings theme={props.theme} changeTheme={props.changeTheme}/> :
        section === "account" ? props.account :
        section === "privacy" ? <RequestSettings bridge={props.bridge}/> :
        section === "models" ? <ModelLibrary controls={controls}
        checkingProviders={props.loading} openProviders={() => props.step("providers")}
        update={props.update} sponsored={props.sponsored} bridge={props.bridge} connections={props.connections}/> :
        section === "deployments" ? <Deployments initial={deployRepo} bridge={props.bridge} account={props.connections.find(c => c.provider === "huggingface")}
          update={props.update} providers={() => props.step("providers")} choose={controls.choose}/> :
        section === "sandboxes" ? <Sandboxes bridge={props.bridge}/> :
        section === "monitors" ? <Monitors bridge={props.bridge}/> :
        section === "voice" ? <VoiceSettings bridge={props.bridge}/> :
        section === "chat" ? <ChatSettings bridge={props.bridge}/> :
        section === "skills" || section === "plugins" || section === "connectors"
          ? <Extensions key={section} section={section} bridge={props.bridge} attach={props.attach}/> :
        section === "permissions" ? <PermissionSettings bridge={props.bridge}/> :
        <>
        <h1>{t("providers.title")}</h1>
        <p>{t("providers.intro")}</p>
        {props.loading && <p role="status">{t("providers.checking")}</p>}
        {(["Subscriptions", "Provider accounts"] as const).map(section =>
          <div className="group" key={section}>
            <header><h2>{section === "Subscriptions" ? t("providers.subscriptions") : t("providers.accounts")}</h2><p>{section === "Subscriptions"
              ? t("providers.subscriptionsHint")
              : t("providers.accountsHint")}</p></header>
            {providers.filter(c => c.provider !== "local" && (c.provider === "claude" || c.provider === "codex") === (section === "Subscriptions")).map(c =>
              <ProviderRow key={c.account ?? (c.provider === "custom" && !c.connected ? "add-custom" : c.provider)} info={c} bridge={props.bridge} update={props.update}/>)}
          </div>)}
        <LocalModels controls={controls} bridge={props.bridge} info={local} update={props.update}/>
      </>}
      </div>
    </section>
  </dialog>;
}

function ProviderRow({ info, bridge, update }: Pick<Props, "bridge" | "update"> & { info: Connection }) {
  const { provider, connected, detail } = info;
  const local = provider === "claude" || provider === "codex";
  const endpointField = provider === "custom" || provider === "litellm" || provider === "cloudflare" || provider === "lysios";
  const gateway = endpointField || provider === "vercel" || provider === "nvidia";
  const defaultURL = provider === "litellm" ? "http://localhost:4000/v1" : "";
  const login = useProviderLogin(bridge);
  const { t } = useI18n();
  const [clientId, setClientId] = useState("");
  const configureLogin = endpointField || provider === "vercel" && !info.loginConfigured;
  const [endpoint, setEndpoint] = useState("");
  const [ids, setIds] = useState("");
  const optionalKey = gateway && (connected && (!endpointField || info.gateway?.endpoint === endpoint.trim()) ||
    provider === "custom" || provider === "litellm" || provider === "lysios");
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState("");
  const [namespace, setNamespace] = useState(connected ? info.namespace ?? "" : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function close() { setKey(""); setEditing(false); setError(""); }
  function signIn() {
    if (!supportsLogin(provider)) return;
    const options = editing && gateway ? {
      endpoint: endpointField ? endpoint.trim() : undefined,
      modelIds: ids.split(/[,\n]+/).map(id => id.trim()).filter(Boolean),
    } : info.gateway;
    void act(() => login.start(provider, {
      namespace: editing ? namespace : connected ? info.namespace : "",
      gateway: options, clientId,
    }));
  }
  function save() {
    const account: Account = info.account ?? (provider === "custom" && !connected
      ? `custom@${crypto.randomUUID()}` : provider as CloudId);
    return bridge.configure(account, key, namespace, gateway ? {
      endpoint: endpointField ? endpoint.trim() : undefined,
      modelIds: ids.split(/[,\n]+/).map(id => id.trim()).filter(Boolean),
    } : undefined);
  }
  async function act(action: () => Promise<Connection>) {
    setBusy(true); setError("");
    try { update(await action()); close(); }
    catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  return <section className="provider" data-setting={provider}>
    <div className="row">
      <ProviderLogo provider={provider}/>
      <div className="grow"><strong>{names[provider]}</strong><p>{provider === "codex" && "Codex CLI · "}{info.account && info.gateway?.endpoint && info.gateway.endpoint + " · "}
        {connected || local || !supportsLogin(provider) ? detail : provider === "huggingface" ? "Browser login with the hf CLI or an API key" :
          provider === "openrouter" ? "Sign in to authorize a key for Martyn" :
          provider === "litellm" ? "Browser login on a compatible proxy or an API key" :
          provider === "cloudflare" ? "Cloudflare Access or an API token" : "Vercel App sign-in or an API key"}</p></div>
      {login.pending ? <button className="secondary" type="button" onClick={login.cancel}>{t("providers.cancelSignIn")}</button> :
        !editing && !configureLogin && supportsLogin(provider) && !connected &&
          <button className="secondary" disabled={busy} onClick={signIn}>{t("providers.signIn")}</button>}
      {connected && info.models.length > 0 && <Check className="ok" aria-label={t("providers.available")}/>}
      {(connected || local) && <button className="icon" disabled={busy} title={t("providers.refresh", { provider: names[provider] })}
        onClick={() => void act(() => bridge.refresh(info.account ?? provider))}><RefreshCw className={busy ? "spin" : ""}/></button>}
      {!local && <button className="secondary" disabled={busy} onClick={() => { if (editing) close(); else {
          setNamespace(connected ? info.namespace ?? "" : "");
          setEndpoint(info.gateway?.endpoint ?? defaultURL);
          setIds(info.gateway?.modelIds?.join("\n") ?? "");
          setEditing(true);
        } }}>
        {editing ? <X aria-label={t("dialog.cancel")}/> : connected ? t("providers.manage") : endpointField ? t("providers.addEndpoint") : configureLogin ? t("providers.connect") : t("providers.addKey")}
      </button>}
    </div>
    {login.pending && <p role="status" className="providerStatus">{provider === "claude" ? <>
      Finish Claude Code authorization in your browser and keep this window open.{" "}
      <button className="secondary" type="button" onClick={() => {
        setError("");
        void bridge.reopenClaude().catch(err => setError(message(err)));
      }}>Reopen sign-in</button>
    </> : login.status}</p>}
    {editing && <form onSubmit={e => { e.preventDefault(); void act(save); }}>
      {endpointField && <label>API base URL
        <small>{provider === "lysios" ? "OpenAI-compatible server hosting OBLITERATUS weights, such as a Hugging Face Inference Endpoint, vLLM or LM Studio. Lysios does not host them." :
          provider === "cloudflare" ? "For Access sign-in use https://your-domain/compat with cloudflared installed. For a token use the account /ai/v1 or gateway /compat URL." :
          "OpenAI-compatible chat completions. Use HTTPS or a local server on this computer."}</small>
        <input autoFocus readOnly={!!info.account} type="url" required spellCheck={false} value={endpoint} onChange={e => setEndpoint(e.target.value)}
          placeholder={provider === "cloudflare" ? "https://gateway.ai.cloudflare.com/v1/account/gateway/compat" :
            provider === "lysios" ? "https://xxxx.endpoints.huggingface.cloud/v1 or http://localhost:8000/v1" : "https://example.com/v1"}/>
      </label>}
      {provider === "huggingface" && <label>Dedicated endpoint namespace (optional)
        <small>Leave blank to use your own account in Deployments.</small>
        <input value={namespace} onChange={e => setNamespace(e.target.value)} placeholder="User or organization" />
      </label>}
      {provider === "vercel" && !info.loginConfigured && <label>Vercel App client ID for sign-in
        <small>Use a public app with AI Gateway Use permission and callback http://localhost:43193/callback.</small>
        <input placeholder="Public client ID" value={clientId} onChange={e => setClientId(e.target.value)} spellCheck={false}/>
      </label>}
      <label>{t("providers.apiKey", { provider: names[provider] })}
        <input autoFocus={!endpointField} type="password" autoComplete="off" required={!optionalKey} spellCheck={false}
          placeholder={connected && gateway ? t("providers.keepKey") : optionalKey ? t("providers.optionalKey") : t("providers.pasteKey")}
          value={key} onChange={e => setKey(e.target.value)} />
      </label>
      {gateway && <label>Model IDs {provider !== "cloudflare" && "(optional)"}
        <small>{provider === "lysios" ? "OBLITERATUS repositories your server hosts. Leave blank to use the models it lists, or the whole OBLITERATUS catalog." :
          <>One per line or separated by commas. {provider !== "cloudflare" && "Leave blank for automatic discovery. "}Manual IDs are checked at first use.</>}</small>
        <textarea required={provider === "cloudflare"} rows={2} spellCheck={false} value={ids}
          placeholder={provider === "cloudflare" ? "@cf/organization/model" : provider === "lysios" ? "OBLITERATUS/Qwen3.6-27B-OBLITERATED" : "organization/model"} onChange={e => setIds(e.target.value)}/>
      </label>}
      <div className="actions">{connected && <button type="button" className="danger" disabled={busy}
        onClick={() => void act(() => bridge.disconnect(info.account ?? provider as CloudId))}>{endpointField || info.signedIn ? t("providers.disconnect") : t("providers.removeKey")}</button>}
        <span className="spacer"/>
        {supportsLogin(provider) && <button type="button" className="secondary" onClick={signIn}
          disabled={busy || !!key.trim() || (provider === "vercel" && !info.loginConfigured && !clientId.trim()) ||
            (endpointField && !endpoint.trim()) || (provider === "cloudflare" && !ids.trim())}>
          {provider === "cloudflare" ? t("providers.signInAccess") : info.signedIn ? t("providers.signInAgain") : t("providers.signIn")}</button>}
        <button className="primary" disabled={busy || !optionalKey && !key.trim()}>{busy ? t("providers.updating") : t("providers.saveAndLoad")}</button>
      </div>
    </form>}
    {error && <p role="alert">{error}</p>}
  </section>;
}


// These display preferences are local to the desktop renderer, like the existing
// activity and prompt settings. Restore them before Workspace's first render.
const appearanceKey = "martyn:appearance";
const displayChoices = {
  interface: { title: "Interface font", options: { default: "Default", system: "System", humanist: "Humanist" } },
  response: { title: "Response font", options: { default: "Default", match: "Match interface", serif: "Serif", sans: "Sans serif" } },
  motion: { title: "Motion", options: { default: "System", reduce: "Reduced" } },
  contrast: { title: "Contrast", options: { default: "System", high: "Increased" } },
};
type DisplayKey = keyof typeof displayChoices;
const displayKeys = Object.keys(displayChoices) as DisplayKey[];
function restoreDisplay() {
  try {
    const saved = JSON.parse(localStorage.getItem(appearanceKey) ?? "{}");
    for (const key of displayKeys) {
      if (Object.hasOwn(displayChoices[key].options, saved?.[key])) document.documentElement.dataset[key] = saved[key];
    }
  } catch { /* Leave the system settings in effect if storage is unavailable. */ }
}
if (typeof document !== "undefined") restoreDisplay();

function GeneralSettings({ theme, changeTheme }: Pick<Props, "theme" | "changeTheme">) {
  const { t, preference, setPreference } = useI18n();
  const detected = locales.find(l => l.code === systemLocale())!;
  const [error, setError] = useState("");
  const [display, setDisplay] = useState(() => Object.fromEntries(
    displayKeys.map(key => [key, document.documentElement.dataset[key] ?? "default"])));
  function choice(key: DisplayKey, description?: string) {
    const { title, options } = displayChoices[key];
    return <label className="row" data-setting={key}>
      <div className="grow"><strong>{title}</strong>{description && <p>{description}</p>}</div>
      <select value={display[key]} onChange={e => {
        const value = e.target.value;
        const next = { ...display, [key]: value };
        try {
          localStorage.setItem(appearanceKey, JSON.stringify(next));
          document.documentElement.dataset[key] = value;
          setDisplay(next);
          setError("");
        } catch { setError("Couldn’t save the display preference on this computer."); }
      }}>
        {Object.entries(options).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>
    </label>;
  }
  return <>
    <h1>General</h1>
    <div className="group settingsDisplay" data-setting="appearance">
      <header><h2>{t("settings.appearance")}</h2></header>
      <div className="row" data-setting="theme">
        <strong className="grow">{t("appearance.theme")}</strong>
        <div className="segments" role="group" aria-label={t("appearance.theme")}>
          {([["system", Monitor, "appearance.system"], ["light", Sun, "appearance.light"], ["dark", Moon, "appearance.dark"]] as const)
            .map(([id, Icon, key]) => <button type="button" key={id} title={t(key)} aria-label={t(key)}
              aria-pressed={theme === id} onClick={() => changeTheme(id)}><Icon/></button>)}
        </div>
      </div>
      {choice("interface")}
      {choice("response")}
      <label className="row" data-setting="language">
        <div className="grow"><strong>{t("language.title")}</strong><p>{t("language.hint")}</p></div>
        <select className="languageSelect" value={preference} onChange={e => setPreference(e.target.value as typeof preference)}>
          <option value="system">{t("language.system", { language: detected.native })}</option>
          {locales.map(l => <option key={l.code} value={l.code} lang={l.code}>{l.native === l.name ? l.native : l.native + " — " + l.name}</option>)}
        </select>
      </label>
    </div>
    <div className="group settingsDisplay">
      <header><h2>Accessibility</h2></header>
      {choice("motion", "Reduce motion in Martyn or follow your system setting.")}
      {choice("contrast", "Increase contrast for text and controls or follow your system setting.")}
    </div>
    {error && <p role="alert">{error}</p>}
  </>;
}

/** "Always allow" answers kept in the profile, each revocable. */
function PermissionSettings({ bridge }: { bridge: NullwrightBridge }) {
  const { t, locale } = useI18n();
  const [grants, setGrants] = useState<ApprovalGrant[]>();
  const [error, setError] = useState("");
  useEffect(() => { bridge.approvalGrants().then(setGrants, err => setError(message(err))); }, [bridge]);
  const revoke = (id?: string) => bridge.revokeApproval(id).then(next => { setGrants(next); setError(""); }, err => setError(message(err)));
  return <>
    <h1>{t("settings.permissions")}</h1>
    <div className="group">
      <header><h2>{t("permissions.title")}</h2><p>{t("permissions.hint")}</p></header>
      {error && <p role="alert">{error}</p>}
      {grants?.length === 0 && <div className="row"><p className="grow">{t("permissions.empty")}</p></div>}
      {grants?.map(grant => <div className="row grantRow" key={grant.id}>
        <div className="grow"><strong>{grant.title}</strong>
          <time dateTime={new Date(grant.granted).toISOString()}>{t("permissions.granted", { date: new Date(grant.granted).toLocaleDateString(locale, { dateStyle: "medium" }) })}</time></div>
        <button type="button" className="secondary" onClick={() => void revoke(grant.id)}>{t("permissions.revoke")}</button>
      </div>)}
      {!!grants && grants.length > 1 && <div className="row"><span className="grow"/>
        <button type="button" className="secondary" onClick={() => void revoke()}>{t("permissions.revokeAll")}</button></div>}
    </div>
  </>;
}

function ChatSettings({ bridge }: { bridge: NullwrightBridge }) {
  const { t } = useI18n();
  const [detail, setDetail] = useState(() => localStorage.getItem("detail") === "full");
  const [suggestions, setSuggestions] = useState(() => localStorage.getItem("suggestions") !== "off");
  return <>
    <h1>{t("settings.chat")}</h1>
    <div className="group">
      <label className="row" data-setting="activity"><div className="grow"><strong>{t("chatSettings.fullActivity")}</strong><p>{t("chatSettings.fullActivityHint")}</p></div>
        <input type="checkbox" role="switch" checked={detail} onChange={e => {
          setDetail(e.target.checked); localStorage.setItem("detail", e.target.checked ? "full" : "normal");
        }}/>
      </label>
      <label className="row" data-setting="suggestions"><div className="grow"><strong>{t("chatSettings.suggestions")}</strong><p>{t("chatSettings.suggestionsHint")}</p></div>
        <input type="checkbox" role="switch" checked={suggestions} onChange={e => {
          setSuggestions(e.target.checked); localStorage.setItem("suggestions", e.target.checked ? "on" : "off");
        }}/>
      </label>
    </div>
    <RequestSettings bridge={bridge} embedded/>
    <LearningSettings bridge={bridge}/>
    <div className="group"><header><h2>{t("chatSettings.localContext")}</h2>
      <p>{t("chatSettings.localContextHint")}</p>
    </header></div>
  </>;
}


function RequestSettings({ bridge, embedded = false }: { bridge: NullwrightBridge; embedded?: boolean }) {
  const [prefs, setPrefs] = useChatSettings(bridge);
  const [failed, setFailed] = useState("");
  const change = (next: Partial<ChatSettingsValue>) => { setFailed(""); setPrefs(next).catch(err => setFailed(message(err))); };
  return <>
    {!embedded && <h1>Privacy</h1>}
    <div className="group"><header><h2>Requests</h2>
      <p>Control which models receive your messages and review requests before sending them.</p></header>
      <label className="row" data-setting="preview"><div className="grow"><strong>Preview requests before they're sent</strong>
        <p>Shows each reply's first request to an API or local model: the destination, system prompt, messages, tools and extra fields.
          Nothing is sent until you choose Send. Claude Code and Codex build their own requests, so they aren't shown.</p></div>
        <input type="checkbox" role="switch" disabled={!prefs} checked={!!prefs?.previewRequests} onChange={e => change({ previewRequests: e.target.checked })}/>
      </label>
      <label className="row" data-setting="private"><div className="grow"><strong>Private mode</strong>
        <p>Replies, councils, swarms and proofreading use only models on this computer. Web lookups, sandboxes, on-chain data and
          other cloud tools are off, and replies can edit files in the chat's folder but not run commands. Also beside the model name.</p></div>
        <input type="checkbox" role="switch" disabled={!prefs} checked={!!prefs?.privateMode} onChange={e => change({ privateMode: e.target.checked })}/>
      </label>
      {failed && <p role="alert">{failed}</p>}
    </div>
  </>;
}
