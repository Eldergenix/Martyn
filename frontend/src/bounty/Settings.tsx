import { Sandboxes } from "./Sandboxes";
import { VoiceSettings } from "./chat/VoiceSettings";
import { ProviderLogo } from "./ProviderLogo";
import { useEffect, useState } from "react";
import { ArrowLeft, Radar, KeyRound, Cloud, Container, Monitor, Moon, Sun, RefreshCw, Check, X, Boxes, BookOpen, Plug, Puzzle, Mic, MessageCircle, Languages, ShieldCheck } from "lucide-react";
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

const sections = [
  ["providers", "settings.providers", KeyRound], ["models", "settings.models", Boxes], ["deployments", "settings.deployments", Cloud],
  ["sandboxes", "settings.sandboxes", Container], ["monitors", "settings.monitors", Radar], ["chat", "settings.chat", MessageCircle], ["voice", "settings.voice", Mic],
  ["connectors", "settings.connectors", Plug], ["plugins", "settings.plugins", Puzzle], ["skills", "settings.skills", BookOpen],
  ["appearance", "settings.appearance", Monitor], ["language", "settings.language", Languages],
  ["permissions", "settings.permissions", ShieldCheck],
] as const;
export type SettingsSection = (typeof sections)[number][0];
export type Theme = "system" | "light" | "dark";
type Props = {
  hub: HubControls["hub"];
  bridge: NullwrightBridge; sponsored: Model[]; connections: Connection[]; theme: Theme; changeTheme: (theme: Theme) => void;
  section: SettingsSection; step: (s: SettingsSection) => void; attach: (text:string) => void;
  choose: (id: string) => void; back: () => void; update: (next: Connection) => void; loading: boolean;
};
export function Settings(props: Props) {
  const [deployRepo, setDeployRepo] = useState("");
  const { t } = useI18n();
  const { section } = props;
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
  return <div className="settings layout">
    <aside>
      <div className="tools drag" />
      <button className="back" onClick={props.back}><ArrowLeft/>{t("settings.title")}</button>
      <nav>
        {sections.filter(([id]) =>
          (id !== "voice" || props.bridge.dictationAvailable)).map(([id, title, Icon]) => <button key={id} aria-current={section === id ? "page" : undefined} onClick={() => { setDeployRepo(""); props.step(id); }}><Icon/>{t(title)}</button>)}
      </nav>
    </aside>
    <section className="settingsPage"><div className="tools drag"/><div className="scroll"><div className="settingsColumn">
      {section === "models" ? <ModelLibrary controls={controls}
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
        section === "language" ? <LanguageSettings/> :
        section === "permissions" ? <PermissionSettings bridge={props.bridge}/> :
        section === "appearance" ? <>
        <h1>{t("settings.appearance")}</h1>
        <div className="group"><div className="row"><strong>{t("appearance.theme")}</strong><span className="spacer"/>
          <div className="segments">{([["system", Monitor, "appearance.system"], ["light", Sun, "appearance.light"], ["dark", Moon, "appearance.dark"]] as const).map(([id, Icon, key]) =>
            <button key={id} aria-pressed={props.theme === id} onClick={() => props.changeTheme(id)}><Icon/>{t(key)}</button>)}</div>
        </div></div>
      </> : <>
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
    </div></div></section>
  </div>;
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
  return <section className="provider">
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
    {login.pending && <p role="status" className="providerStatus">{login.status}</p>}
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


function LanguageSettings() {
  const { t, preference, setPreference } = useI18n();
  const detected = locales.find(l => l.code === systemLocale())!;
  return <>
    <h1>{t("settings.language")}</h1>
    <div className="group">
      <label className="row"><div className="grow"><strong>{t("language.title")}</strong><p>{t("language.hint")}</p></div>
        <select className="languageSelect" value={preference} onChange={e => setPreference(e.target.value as typeof preference)}>
          <option value="system">{t("language.system", { language: detected.native })}</option>
          {locales.map(l => <option key={l.code} value={l.code} lang={l.code}>{l.native === l.name ? l.native : l.native + " — " + l.name}</option>)}
        </select>
      </label>
    </div>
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
  const [prefs, setPrefs] = useChatSettings(bridge);
  const [failed, setFailed] = useState("");
  const change = (next: Partial<ChatSettingsValue>) => { setFailed(""); setPrefs(next).catch(err => setFailed(message(err))); };
  const [detail, setDetail] = useState(() => localStorage.getItem("detail") === "full");
  const [suggestions, setSuggestions] = useState(() => localStorage.getItem("suggestions") !== "off");
  return <>
    <h1>{t("settings.chat")}</h1>
    <div className="group">
      <label className="row"><div className="grow"><strong>{t("chatSettings.fullActivity")}</strong><p>{t("chatSettings.fullActivityHint")}</p></div>
        <input type="checkbox" checked={detail} onChange={e => {
          setDetail(e.target.checked); localStorage.setItem("detail", e.target.checked ? "full" : "normal");
        }}/>
      </label>
      <label className="row"><div className="grow"><strong>{t("chatSettings.suggestions")}</strong><p>{t("chatSettings.suggestionsHint")}</p></div>
        <input type="checkbox" checked={suggestions} onChange={e => {
          setSuggestions(e.target.checked); localStorage.setItem("suggestions", e.target.checked ? "on" : "off");
        }}/>
      </label>
    </div>
    <div className="group"><header><h2>Requests</h2>
      <p>What leaves Martyn when a model replies. Martyn enforces these, not just this window.</p></header>
      <label className="row"><div className="grow"><strong>Preview requests before they're sent</strong>
        <p>Shows each reply's first request to an API or local model: the destination, system prompt, messages, tools and extra fields.
          Nothing is sent until you choose Send. Claude Code and Codex build their own requests, so they aren't shown.</p></div>
        <input type="checkbox" disabled={!prefs} checked={!!prefs?.previewRequests} onChange={e => change({ previewRequests: e.target.checked })}/>
      </label>
      <label className="row"><div className="grow"><strong>Private mode</strong>
        <p>Replies, councils, swarms and proofreading use only models on this computer. Web lookups, sandboxes, on-chain data and
          other cloud tools are off, and replies can edit files in the chat's folder but not run commands. Also beside the model name.</p></div>
        <input type="checkbox" disabled={!prefs} checked={!!prefs?.privateMode} onChange={e => change({ privateMode: e.target.checked })}/>
      </label>
      {failed && <p role="alert">{failed}</p>}
    </div>
    <LearningSettings bridge={bridge}/>
    <div className="group"><header><h2>{t("chatSettings.localContext")}</h2>
      <p>{t("chatSettings.localContextHint")}</p>
    </header></div>
  </>;
}
