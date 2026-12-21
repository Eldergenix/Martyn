import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ChevronRight, Download, LockKeyhole, Plus, Search } from "lucide-react";
import { chatProviders, names, type Model } from "../../../source/shared/nullwright";
import { endpointStatus } from "../../../source/shared/deployments";
import { message } from "./reports";
import type { SettingsSection } from "./Settings";
import { ProviderLogo } from "./ProviderLogo";
import { councilSeats, isFree, matchesModel, modelContext, modelEffort, setCouncilChoice, setModelEffort, setSubAgentChoice, useCouncilChoice, useSubAgentChoice } from "./models/selection";
import { automaticSubAgent, eligible } from "./chat/swarm";
import { menuPosition, moveMenuFocus, usePickerMenu } from "./models/usePickerMenu";
import { RankBadge } from "./models/Rankings";
import { ObliterateButton, ObliteratedBadge, isObliterated, useObliterations } from "./models/Obliteration";
import { localCatalog } from "../../../source/shared/localModels";
import { installedAs, useAddedLocal } from "./models/localCatalog";
import "./models/models.css";

type Props = {
  model?: Model; models: Model[]; select: (id: string) => void; settings: (section: SettingsSection) => void; connectModel?: ConnectModel;
  chat?: boolean; worker?: boolean; threadEffort?: string; changeEffort?: (effort: string) => void;
  /** Council mode: the selected model chairs, and the user picks up to three more members. */
  council?: boolean;
  /** Every model installed, hidden ones included, so a hidden local model still counts as installed. Defaults to `models`. */
  inventory?: Model[];
  /** Private mode: only models on this computer, with no shortcuts to cloud providers or featured cloud models. */
  localOnly?: boolean;
};
type Submenu = "effort" | "more" | "agent" | "council";
// Display only. Availability still comes from a matching connected model.
const pinnedModels: Model[] = [
  { id: "kimi-pro", provider: "lysios", modelId: "OBLITERATUS/Kimi-K3.1-Pro-OBLITERATED", label: "Kimi-K3.1 Pro OBLITERATED" },
  { id: "qwen4", provider: "lysios", modelId: "OBLITERATUS/Qwen4-35B-A3B-OBLITERATED", label: "Qwen4-35B-A3B-OBLITERATED" },
];
// Public IDs identify what to verify. Only a returned, connected route can be selected.
const shortcuts = [
  { provider: "abliteration", label: "Abliterated Large v2", modelId: "abliterated-model-large-v2" },
  { provider: "hinoki", label: "Hinoki Offensive One", modelId: "hinoki-offensive" },
  { provider: "notholy", label: "Vector Flash 1214", modelId: "notholy-vector-1214" },
  { provider: "notholy", label: "Wraith", modelId: "notholy-wraith" },
] as const;
type Shortcut = typeof shortcuts[number];
function pickerLabel(model: Model) {
  return shortcuts.find(s => s.provider === model.provider && s.modelId === model.modelId)?.label ?? model.label;
}
export type ConnectModel = (target: Shortcut, key: string) => Promise<string>;
const effortLabel = (value?: string) => !value ? "Default" : value === "xhigh" ? "Extra high" : value[0].toUpperCase() + value.slice(1);

function badges(model: Model, compact = false, obliterated = false) {
  return <>
    {obliterated && <ObliteratedBadge compact={compact}/>}
    {model.endpointState && !compact && <span className="hfStatus" data-state={model.endpointState}>{endpointStatus(model.endpointState)}</span>}
    {model.defenseAccess && <span className="modelCVP" title="CVP: Defense Access">{compact ? "CVP" : "CVP: Defense Access"}</span>}
    {isFree(model) && <span className="mpFree" title={model.source === "sponsored" ? "Shared free access" : "Free with your key"}>Free</span>}
  </>;
}

function KeyForm({ target, connect, cancel, done }: {
  target: Shortcut; connect: ConnectModel; cancel: () => void; done: (id: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const { provider, label } = target;

  async function submit(event: FormEvent<HTMLFormElement>) {
    // This portal is a React descendant of the chat form. Never submit the draft.
    event.preventDefault();
    event.stopPropagation();
    const field = input.current;
    if (pending || !field) return;
    const key = field.value.trim();
    if (!key) { setError("Enter an API key."); field.focus(); return; }
    setPending(true);
    setError("");
    field.value = "";
    try {
      const id = await connect(target, key);
      // Dismissing the picker or changing threads withdraws the selection.
      if (field.isConnected) done(id);
    } catch (err) {
      if (!field.isConnected) return;
      setPending(false);
      setError(message(err));
      field.focus();
    }
  }
  return <form className="mpKeyForm" onSubmit={submit} aria-busy={pending} onKeyDown={e => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); cancel(); }
  }}>
    <strong><ProviderLogo provider={provider} size={16}/>{label}</strong>
    <label>{names[provider]} API key
      <input ref={input} type="password" autoFocus autoComplete="off" autoCapitalize="none"
        spellCheck={false} placeholder="Paste API key" readOnly={pending} required maxLength={4096}
        onInput={() => setError("")}/>
    </label>
    {error ? <small role="alert">{error}</small> : <small role="status">
      {pending ? "Verifying model access…" : (chatProviders.includes(provider) ? "" : "Proofreading only. ") + "Verified keys are encrypted on this device."}
    </small>}
    <div>
      <button type="button" className="secondary" onClick={cancel}>{pending ? "Dismiss" : "Cancel"}</button>
      <button type="submit" className="primary" disabled={pending}>{pending ? "Verifying…" : "Verify & select"}</button>
    </div>
  </form>;
}

export function ModelPicker({ threadEffort, changeEffort, model, models, select, settings, chat, worker, connectModel, council, localOnly, inventory }: Props) {
  const [sub, setSub] = useState<Submenu>();
  const [query, setQuery] = useState("");
  const [keyTarget, setKeyTarget] = useState<Shortcut>();
  // Members listed first, fixed when the council submenu opens so rows don't move while ticking them.
  const [councilFirst, setCouncilFirst] = useState<readonly string[]>([]);
  const { anchor, trigger, panel, host, show, close } = usePickerMenu("end", () => {
    setSub(undefined); setKeyTarget(undefined);
  });
  const main = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const effortButton = useRef<HTMLButtonElement>(null);
  const agentButton = useRef<HTMLButtonElement>(null);
  const councilButton = useRef<HTMLButtonElement>(null);
  // Council members other than the chair. Disconnected models drop out.
  const savedCouncil = useCouncilChoice();
  const councilOptions = council ? models.filter(m => m.id && chatProviders.includes(m.provider)) : [];
  const members = savedCouncil.map(id => councilOptions.find(m => m.id === id)).filter((m): m is Model => !!m && m.id !== model?.id);
  function toggleMember(m: Model) {
    const ids = members.map(x => x.id);
    setCouncilChoice(ids.includes(m.id) ? ids.filter(id => id !== m.id) : [...ids, m.id]);
  }
  const listId = useId();
  // The chat picker also sets the model Swarm runs its sub-agents on.
  const savedAgent = useSubAgentChoice();
  const agentOptions = chat ? models.filter(eligible) : [];
  const chosenAgent = agentOptions.find(m => m.id === savedAgent);
  const autoAgent = automaticSubAgent(agentOptions) ?? (model && eligible(model) ? model : undefined);
  const obliterations = useObliterations();
  const addedLocal = useAddedLocal();
  const effort = chat && model ? modelEffort(model, threadEffort) : undefined;
  const supportsEffort = chat && !!model?.efforts?.length;
  const title = model ? [names[model.provider], model.provider === "huggingface" ? model.label : model.modelId || model.label, effort].filter(Boolean).join(" · ") : "Choose model";
  const rows = anchor ? models.slice() : [];
  // Match the exact checkpoint on an existing picker route. Never select a public catalog ID.
  const featured = worker || localOnly || !anchor ? [] : pinnedModels.map(entry => {
    const route = model?.modelId === entry.modelId ? model : rows.find(m => m.modelId === entry.modelId);
    return { entry, route };
  });
  const ordinary = rows.filter(m => !featured.some(item => item.route === m));
  // Keep a single group for each provider, even when it has several key shortcuts.
  // Once connected, show only routes returned by the picker with the user's visibility preferences.
  const defaults = worker || localOnly || !anchor || !connectModel ? [] : shortcuts;
  const dedicated: Model[] = [], remaining: Model[] = [];
  for (const item of ordinary) {
    const groupByProvider = !worker && (defaults.some(s => s.provider === item.provider) || isObliterated(item, obliterations));
    (groupByProvider ? dedicated : remaining).push(item);
  }
  const missing = defaults.filter(s => !dedicated.some(m => m.provider === s.provider));
  // Surface connected providers even when the current one has many models.
  const firstByProvider = remaining.filter((m, i) => remaining.findIndex(item => item.provider === m.provider) === i);
  const primary = [...new Set([...(model && remaining.includes(model) ? [model] : []), ...firstByProvider, ...remaining])].slice(0, 6);
  const filtered = sub !== "more" ? [] : query.trim()
    ? ordinary.filter(m => {
      const label = pickerLabel(m);
      return matchesModel(m, query) || (label !== m.label && matchesModel({ ...m, label }, query));
    })
    : ordinary;
  const searching = sub === "more" && !!query.trim();
  const pinnedMatches = searching ? featured.filter(({ entry, route }) =>
    matchesModel(entry, query) || (route && matchesModel(route, query))) : featured.filter(item => item.route);
  const missingMatches = searching ? missing.filter(s => matchesModel({ ...s, id: "" }, query)) : [];
  // Local models the user added from the catalog but hasn't installed yet. Choosing one opens Settings to install it.
  const wantedLocal = sub !== "more" || worker ? [] : localCatalog.filter(entry => addedLocal.includes(entry.id) && !installedAs(entry, inventory ?? models) &&
    (!searching || matchesModel({ id: "", provider: "local", label: entry.name }, query)));
  const target = sub === "effort" ? effortButton.current : sub === "agent" ? agentButton.current : sub === "council" ? councilButton.current : more.current;
  const councilRows = sub === "council" ? councilOptions.filter(m => m.id !== model?.id && matchesModel(m, query))
    .sort((a, b) => Number(councilFirst.includes(b.id)) - Number(councilFirst.includes(a.id))).slice(0, 60) : [];
  const agentRows = sub === "agent" ? agentOptions.filter(m => matchesModel(m, query)).slice(0, 60) : [];

  function open(withEffort = false) {
    if (!show()) return;
    window.dispatchEvent(new Event("nullwright-picker-open"));
    setSub(undefined);
    if (withEffort) requestAnimationFrame(() => reveal("effort", true));
  }
  function reveal(kind?: Submenu, focus = false) {
    if (kind !== sub) setQuery("");
    if (kind === "council" && sub !== "council") setCouncilFirst(members.map(m => m.id));
    setSub(kind);
    if (focus) requestAnimationFrame(() => {
      panel.current?.querySelector<HTMLElement>(".mpSub input, .mpSub [aria-checked=true]")?.focus();
    });
  }
  function back() {
    if (!sub) return close();
    target?.focus({ preventScroll: true });
    reveal();
  }
  useLayoutEffect(() => { if (anchor) main.current?.focus({ preventScroll: true }); }, [anchor]);

  useEffect(() => {
    function shortcut(e: globalThis.KeyboardEvent) {
      if (e.defaultPrevented) return;
      const owner = trigger.current?.closest(".conversation");
      if (owner && document.querySelectorAll(".conversation").length > 1 &&
          !owner.contains(e.target as Node) && !panel.current?.contains(e.target as Node)) return;
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || document.querySelector("dialog[open]")) return;
      const key = e.key.toLowerCase();
      if (key !== "i" && !(key === "e" && supportsEffort)) return;
      e.preventDefault();
      if (key === "i" && anchor) close();
      else open(key === "e");
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (keyTarget || e.nativeEvent.isComposing || e.altKey || e.metaKey || e.ctrlKey) return;
    const node = e.target as HTMLElement;
    const input = node instanceof HTMLInputElement;
    const menu = node.closest(".mpMenu");
    if (e.key === "Escape" || (!input && e.key === "ArrowLeft" && sub)) back();
    else if (menu && (e.key === "ArrowDown" || e.key === "ArrowUp" || !input && ["Home", "End"].includes(e.key))) {
      moveMenuFocus(menu, e.key, node);
    } else if (e.key === "ArrowRight" && (node === more.current || node === effortButton.current || node === agentButton.current || node === councilButton.current)) node.click();
    else if (e.key === "Enter" && input) menu?.querySelector<HTMLButtonElement>(".mpModel:enabled, .mpAddKey")?.click();
    else if (!input && menu === main.current && /^[1-9]$/.test(e.key)) {
      main.current?.querySelectorAll<HTMLButtonElement>(".mpTop .mpModel:enabled")[Number(e.key) - 1]?.click();
    } else if (!input && /^[a-zA-Z0-9]$/.test(e.key)) {
      reveal("more", true); setQuery(e.key);
    } else return;
    e.preventDefault(); e.stopPropagation();
  }

  function row(m: Model, number?: number, grouped = false) {
    const selected = m.id === model?.id;
    return <div key={m.id} className="mpModelRow" onPointerEnter={number ? () => reveal() : undefined}>
      <button type="button" className="mpModel" role="menuitemradio" aria-checked={selected}
        disabled={!m.id} title={[names[m.provider], m.provider === "huggingface" ? m.label : m.modelId, m.description, modelContext(m)].filter(Boolean).join("\n")}
        onClick={() => { close(); select(m.id); }}>
        {!grouped && <ProviderLogo provider={m.provider} size={14}/>}<span className="mpName">{pickerLabel(m)}</span>
      </button>
      {chat && !chatProviders.includes(m.provider) && <small>Proofread</small>}
      <RankBadge model={m}/>
      {badges(m, false, isObliterated(m, obliterations))}
      <span className="spacer"/>
      {!worker && <ObliterateButton model={m} state={obliterations}/>}
      {selected ? <Check className="mpCheck"/> : number && m.id ? <kbd>{number}</kbd> : null}
    </div>;
  }
  function providerRows(pins: typeof featured, available: Model[], locked: Shortcut[]) {
    const providerIds = new Set([
      ...pins.map(({ entry, route }) => route?.provider ?? entry.provider),
      ...available.map(m => m.provider),
      ...locked.map(s => s.provider),
    ]);
    // NotHoly leads; the other providers keep their order.
    const ordered = Array.from(providerIds).sort((a, b) => Number(b === "notholy") - Number(a === "notholy"));
    return ordered.map(provider => <div key={provider} className="mpProviderGroup" role="group" aria-label={names[provider]}>
      <h3 className="mpProvider"><ProviderLogo provider={provider} size={15}/>{names[provider]}</h3>
      {pins.map(({ entry, route }) => {
        if ((route?.provider ?? entry.provider) !== provider) return null;
        const selected = route?.id === model?.id && !!route;
        const status = route ? names[route.provider] : "Needs a connected endpoint";
        return <button key={entry.id} type="button" className="mpModel mpPinned" role="menuitemradio"
          aria-checked={selected} disabled={!route} title={entry.modelId + "\n" + status}
          aria-label={entry.label + ", " + status} onClick={() => { if (route) { close(); select(route.id); } }}>
          <span className="mpName">{entry.label}</span><span className="spacer"/>
          {!route ? <LockKeyhole/> : selected && <Check className="mpCheck"/>}
        </button>;
      })}
      {available.filter(m => m.provider === provider).map(m => row(m, undefined, true))}
      {locked.filter(s => s.provider === provider).map(shortcut => {
        const action = "Add " + names[provider] + " API key";
        return <button key={shortcut.modelId} type="button" role="menuitem" className="mpAddKey"
          title={action} aria-label={shortcut.label + ", " + action} aria-haspopup="dialog"
          onClick={() => { setSub(undefined); setKeyTarget(shortcut); }}>
          <span className="mpName">{shortcut.label}</span><span className="spacer"/><Plus aria-hidden="true"/>
        </button>;
      })}
    </div>);
  }
  let number = 0;
  return <div className="picker">
    <button ref={trigger} type="button" className="subtle mpTrigger" title={title}
      aria-label={(worker ? "Choose sub-agent model" : "Choose model") + (model ? ", " + pickerLabel(model) : "")} aria-expanded={!!anchor}
      aria-haspopup="menu" aria-controls={anchor ? listId : undefined} onClick={() => anchor ? close() : open()}>
      {model && <ProviderLogo provider={model.provider} size={15}/>}
      <span className="mpName">{model ? pickerLabel(model) : "Choose model"}</span>
      {effort && <small className="mpEffortValue">{effortLabel(effort)}</small>}
      {model && badges(model, true, isObliterated(model, obliterations))}
      {council && members.length > 0 && <small className="mpCouncilCount" title={members.map(pickerLabel).join(", ")}>+{members.length}</small>}<ChevronDown/>
    </button>
    {anchor && host && createPortal(<div ref={panel} onKeyDown={onKey}>
      {keyTarget && connectModel ? <div className="mpMenu" role="dialog" aria-label={"Connect " + keyTarget.label} id={listId} style={anchor}>
        <KeyForm target={keyTarget} connect={connectModel} cancel={close} done={id => { close(); select(id); }}/>
      </div> : <div ref={main} className="mpMenu" style={anchor} role="menu" id={listId} aria-label="Model" tabIndex={-1}
        data-compact={chat && anchor.top != null && Number(anchor.maxHeight) < 396 || undefined}>
        <div className="mpList mpDefaults">
          {!!primary.length && <div className="mpTop">
            <h3>{chat ? "Orchestrator" : "Model"}</h3>
            {primary.map(m => row(m, m.id ? ++number : undefined))}
          </div>}
          {!!featured.length && !!primary.length && <hr/>}
          {!!featured.length && <div className="mpProviders" onPointerEnter={() => reveal()}>
            <h3>Obliterated</h3>
            {providerRows(featured, dedicated, missing)}
          </div>}
        </div>
        <hr/>
        {supportsEffort && <button ref={effortButton} type="button" role="menuitem" aria-haspopup="menu" aria-expanded={sub === "effort"}
          onPointerEnter={() => reveal("effort")} onClick={() => reveal("effort", true)}>
          Effort<span className="spacer"/><small>{effortLabel(effort)}</small><ChevronRight/>
        </button>}
        {chat && <button ref={agentButton} type="button" role="menuitem" aria-haspopup="menu" aria-expanded={sub === "agent"}
          onPointerEnter={() => reveal("agent")} onClick={() => reveal("agent", true)}>
          Sub-agent<span className="spacer"/><small className="mpAgentValue">{chosenAgent ? pickerLabel(chosenAgent) :
            "Auto" + (autoAgent ? " · " + pickerLabel(autoAgent) : "")}</small><ChevronRight/>
        </button>}
        {council && <button ref={councilButton} type="button" role="menuitem" aria-haspopup="menu" aria-expanded={sub === "council"}
          onPointerEnter={() => reveal("council")} onClick={() => reveal("council", true)}>
          Council<span className="spacer"/><small className="mpAgentValue">{members.length ? members.length + 1 + " models" : "Choose members"}</small><ChevronRight/>
        </button>}
        <button ref={more} type="button" role="menuitem" aria-haspopup="menu" aria-expanded={sub === "more"}
          onPointerEnter={() => reveal("more")} onClick={() => reveal("more", true)}>
          More models<span className="spacer"/><ChevronRight/>
        </button>
      </div>}
      {!keyTarget && sub && target && <div className="mpMenu mpSub" role="menu" aria-label={sub === "more" ? "More models" : sub === "agent" ? "Sub-agent model" : sub === "council" ? "Council members" : "Effort"}
        style={menuPosition(target, "submenu")}>
        {sub === "effort" && model ? <>
          <p>Higher effort gives the model more time to think and can increase usage.</p>
          {["", ...model.efforts ?? []].map(value => <button key={value} type="button" role="menuitemradio"
            aria-checked={value === (effort || "")} onClick={() => { if (changeEffort) changeEffort(value); else setModelEffort(model, value); close(); }}>
            {effortLabel(value)}<span className="spacer"/>{value === (effort || "") && <Check className="mpCheck"/>}
          </button>)}
        </> : sub === "council" ? <>
          <p>The selected model chairs the council and writes the final answer. Add up to {councilSeats} more models to answer and review.</p>
          <label className="mpSearch"><Search/><input aria-label="Search council models" placeholder="Search models" spellCheck={false}
            value={query} onChange={e => setQuery(e.target.value)}/></label>
          <div className="mpList">
            {model && !query.trim() && <button type="button" className="mpModel" role="menuitemcheckbox" aria-checked="true" disabled>
              <ProviderLogo provider={model.provider} size={14}/><span className="mpName">{pickerLabel(model)}</span>
              <span className="spacer"/><small>Chair</small><Check className="mpCheck"/>
            </button>}
            {councilRows.map(m => {
              const chosen = members.includes(m);
              return <button key={m.id} type="button" className="mpModel" role="menuitemcheckbox" aria-checked={chosen}
                disabled={!chosen && members.length >= councilSeats}
                title={[names[m.provider], m.modelId, modelContext(m)].filter(Boolean).join("\n")} onClick={() => toggleMember(m)}>
                <ProviderLogo provider={m.provider} size={14}/><span className="mpName">{pickerLabel(m)}</span>
                <span className="spacer"/>{isFree(m) && <small className="mpFree">Free</small>}{chosen && <Check className="mpCheck"/>}
              </button>;
            })}
            {!councilRows.length && <p>{query ? "No matching models" : "Connect another chat model in Settings."}</p>}
          </div>
        </> : sub === "agent" ? <>
          <p>Swarm runs its sub-agents on this model. The orchestrator plans the work and writes the answer.</p>
          <label className="mpSearch"><Search/><input aria-label="Search sub-agent models" placeholder="Search models" spellCheck={false}
            value={query} onChange={e => setQuery(e.target.value)}/></label>
          <div className="mpList">
            {!query.trim() && <button type="button" className="mpModel" role="menuitemradio" aria-checked={!chosenAgent}
              title="Hinoki Offensive One, then NotHoly Vector Flash 1214, Shade and Pulse. Otherwise the orchestrator."
              onClick={() => { setSubAgentChoice(""); close(); }}>
              <span className="mpName">Automatic</span><span className="spacer"/>
              <small>{autoAgent ? pickerLabel(autoAgent) : "No eligible model"}</small>{!chosenAgent && <Check className="mpCheck"/>}
            </button>}
            {agentRows.map(m => <button key={m.id} type="button" className="mpModel" role="menuitemradio" aria-checked={m === chosenAgent}
              title={[names[m.provider], m.modelId, modelContext(m)].filter(Boolean).join("\n")}
              onClick={() => { setSubAgentChoice(m.id); close(); }}>
              <ProviderLogo provider={m.provider} size={14}/><span className="mpName">{pickerLabel(m)}</span>
              <span className="spacer"/>{m === chosenAgent && <Check className="mpCheck"/>}
            </button>)}
            {!agentRows.length && <p>{query ? "No matching models" : "Connect a chat model in Settings."}</p>}
          </div>
        </> : <>
          <label className="mpSearch"><Search/><input aria-label="Search models" placeholder="Search models" spellCheck={false}
            value={query} onChange={e => setQuery(e.target.value)}/></label>
          <div className="mpList">
            {providerRows(pinnedMatches, filtered, missingMatches)}
            {!!wantedLocal.length && <div className="mpProviderGroup" role="group" aria-label="Local models to install">
              <h3 className="mpProvider"><ProviderLogo provider="local" size={15}/>Local · not installed</h3>
              {wantedLocal.map(entry => <button key={entry.id} type="button" role="menuitem" className="mpAddKey"
                title={entry.bestFor + "\nInstall it with Ollama, LM Studio or Muse Inference."} aria-label={entry.name + ", install in Settings"}
                onClick={() => { close(); settings("providers"); }}>
                <span className="mpName">{entry.name}</span><span className="spacer"/><Download aria-hidden="true"/>
              </button>)}
            </div>}
            {!filtered.length && !pinnedMatches.length && !missingMatches.length && !wantedLocal.length &&
              <p>{query ? "No matching models" : "Add models in Settings."}</p>}
          </div>
          <hr/>
          <button type="button" role="menuitem" onClick={() => { close(); settings(chat && !models.length ? "providers" : "models"); }}>Manage models</button>
        </>}
      </div>}
    </div>, host)}
  </div>;
}
