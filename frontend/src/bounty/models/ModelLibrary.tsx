import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ArrowDown, ArrowUp, Check, ChevronDown, Plus, RefreshCw, Search, SlidersHorizontal, X } from "lucide-react";
import { names, modelLabel, type Connection, type Model, type Provider, type NullwrightBridge } from "../../../../source/shared/nullwright";
import { endpointStatus, rateText, type HFRecipe } from "../../../../source/shared/deployments";
import { message } from "../reports";
import { RankBadge, useRankings } from "./Rankings";
import { compareModels, describe, metrics, noLimits, scores, sortFields, within, type SortField } from "./comparison";
import { supportsLogin, useProviderLogin } from "./useProviderLogin";
import { HubInstaller, type HubControls } from "./HubInstaller";
import { HubBrowser } from "./HubBrowser";
import { hubRepo } from "../../../../source/shared/gguf";
import { ModelFilter } from "./ModelFilter";
import { ProviderLogo } from "../ProviderLogo";
import { currentModel, included, isFree, matchesModel, modelContext, preferences, toggle, visibleModels } from "./selection";
import "./models.css";

const storageKey = "nullwright:picker:v1";
const notify = "nullwright-models-changed";
function subscribe(onChange: () => void) {
  window.addEventListener(notify, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(notify, onChange);
    window.removeEventListener("storage", onChange);
  };
}
function usePreferences() {
  const value = useSyncExternalStore(subscribe, () => localStorage.getItem(storageKey));
  return useMemo(() => preferences(value, [localStorage.getItem("model"), localStorage.getItem("chatModel")]), [value]);
}
export function usePickerModels(connections: Connection[], sponsored: Model[]): Model[] {
  const prefs = usePreferences();
  return useMemo(() => connections.flatMap(c => c.connected ? c.models : []).concat(sponsored)
    .filter(m => currentModel(m, true) && included(m, prefs)), [connections, sponsored, prefs]);
}

export function includeForChat(model: Model) {
  const prefs = preferences(localStorage.getItem(storageKey), [localStorage.getItem("model"), localStorage.getItem("chatModel")]);
  if (!included(model, prefs)) {
    localStorage.setItem(storageKey, JSON.stringify(toggle(model, prefs)));
    window.dispatchEvent(new Event(notify));
  }
}

type Props = {
  controls: HubControls; sponsored: Model[]; connections: Connection[]; bridge: NullwrightBridge;
  update: (next: Connection) => void; checkingProviders: boolean; openProviders: () => void;
};
// Catalogs only cover some providers, and may be empty while accounts load.
const providers = (Object.keys(names) as Provider[]).sort((a, b) => names[a].localeCompare(names[b]));
const features = ["Reasoning", "Vision", "Tools", "Dedicated", "CVP · Defense Access"];
export function ModelLibrary(props: Props) {
  const [browse, setBrowse] = useState(true);
  return <>
    <div className="actions modelViews">
      <h1 className="grow">Models</h1>
      <div className="segments" role="group" aria-label="Model catalogs">
        <button type="button" aria-pressed={browse} onClick={() => setBrowse(true)}><ProviderLogo provider="huggingface" size={15}/>Hugging Face</button>
        <button type="button" aria-pressed={!browse} onClick={() => setBrowse(false)}>Model picker</button>
      </div>
    </div>
    {browse ? <HubBrowser bridge={props.bridge} {...props.controls}/> : <PickerLibrary {...props}/>}
  </>;
}

function PickerLibrary({ connections, bridge, sponsored, update, controls, checkingProviders, openProviders }: Props) {
  const prefs = usePreferences();
  const rankings = useRankings();
  const login = useProviderLogin(bridge);
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState<Provider | "">("");
  const [feature, setFeature] = useState("");
  const [context, setContext] = useState(0);
  const [sort, setSort] = useState<SortField>("name");
  const [descending, setDescending] = useState(false);
  const [category, setCategory] = useState("");
  const [limits, setLimits] = useState(noLimits);
  const [free, setFree] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [added, setAdded] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [pending, setPending] = useState(false);
  const [keyError, setKeyError] = useState("");
  const [limit, setLimit] = useState(40);
  const [recipes, setRecipes] = useState<HFRecipe[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [issues, setIssues] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    bridge.hfRecipes().then(rows => { if (active) setRecipes(rows); }).catch(() => { if (active) setRecipes([]); });
    bridge.modelCatalog().then(catalog => {
      if (!active) return;
      setModels(catalog.models);
      setIssues(catalog.issues);
    }).catch(() => {
      if (active) setIssues(["Could not load the public catalogs."]);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [bridge, reload]);

  const available = useMemo(() => {
    const rows = new Map(models.map(m => [m.id, m]));
    const active = new Set<string>();
    for (const model of sponsored) {
      // Shared and public listings can refer to the same upstream model.
      rows.delete(model.provider + ":" + model.modelId);
    }
    for (const connection of connections) {
      if (!connection.connected) continue;
      for (const model of connection.models) {
        active.add(model.id);
        rows.set(model.id, model);
      }
    }
    for (const model of sponsored) {
      active.add(model.id);
      rows.set(model.id, model);
    }
    const deployed = new Set([...rows.values()].filter(m => m.source === "dedicated").map(m => m.modelId));
    for (const { repo } of recipes) {
      if (deployed.has(repo) || rows.has("huggingface:router:" + repo)) continue;
      const id = "hf-catalog:" + repo;
      rows.set(id, { id, modelId: repo, label: modelLabel("huggingface", repo), provider: "huggingface", source: "dedicated" });
    }
    return visibleModels(Array.from(rows.values()).filter(m => currentModel(m, active.has(m.id))))
      .map(m => ({ model: m, active: active.has(m.id) }));
  }, [connections, models, sponsored, recipes]);

  function change(model: Model) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(toggle(model, prefs)));
      window.dispatchEvent(new Event(notify));
      setFailed(false);
    } catch { setFailed(true); }
  }
  function edit(id?: string) {
    setKeyError("");
    setEditing(id);
  }

  async function activate(model: Model, connection: Connection | undefined, key?: string) {
    if (pending || model.provider === "codex" || model.provider === "claude" || model.provider === "local") return;
    setPending(true);
    setKeyError("");
    try {
      const ids = connection?.gateway?.modelIds;
      const gateway = ids?.length && model.modelId
        ? { ...connection?.gateway, modelIds: [...new Set([...ids, model.modelId])] }
        : connection?.gateway;
      const scope = connection?.connected ? connection.namespace ?? "" : "";
      const next = key === undefined && supportsLogin(model.provider)
        ? await login.start(model.provider, { namespace: scope, gateway, requiredModel: model.id })
        : await bridge.configure(model.provider, key ?? "", scope, gateway, model.id);
      const activated = next.models.find(m => m.id === model.id);
      update(next);
      if (activated && !included(activated, prefs)) change(activated);
      edit();
    } catch (err) { setKeyError(message(err)); }
    finally { setPending(false); }
  }
  const emptyProvider = provider && !available.some(row => row.model.provider === provider) ? names[provider] : undefined;
  const selectedCount = available.filter(({ model, active }) => active && included(model, prefs)).length;
  const count = Object.values(limits).filter(Boolean).length;
  const rows = useMemo(() => available.map(row => ({ ...row, metrics: metrics(row.model, rankings?.index, category) })),
    [available, rankings?.index, category]);
  const results = rows.filter(({ model, active, metrics }) => (!provider || provider === model.provider) &&
    (!added || active && included(model, prefs)) &&
    within(metrics, limits, context, free) &&
    (!feature || (feature === "CVP · Defense Access" ? model.defenseAccess : feature === "Dedicated" ? model.source === "dedicated" : model.features?.includes(feature))) &&
    matchesModel(model, query)).sort((a, b) => compareModels(a, b, sort, descending));
  const direction = sort === "free" ? descending ? "Free first" : "Paid first" : descending ? "Descending" : "Ascending";
  function reset() {
    setLimits(noLimits); setCategory(""); setContext(0); setFeature(""); setProvider("");
    setAdded(false); setFree(false); setLimit(40);
  }
  return <>
    <p>Choose models for the picker. Select Needs key to sign in or add a key. Shared free models work without one.</p>
    <div className="group"><HubInstaller {...controls}/></div>
    <div className="modelLibrary group">
      <label className="search"><Search/>
        <input autoFocus aria-label="Search models" placeholder="Search by name, model ID or provider" value={query} onChange={e => { setQuery(e.target.value); setLimit(40); }}/>
        {query && <button type="button" title="Clear search" className="icon" onClick={() => setQuery("")}><X/></button>}
      </label>
      <div className="mlFilters">
        <ModelFilter title="Provider" placeholder="All providers" value={provider}
          onChange={id => { setProvider(id); setLimit(40); }}
          options={[{ value: "", label: "All providers" },
            ...providers.map(id => ({ value: id, label: names[id], provider: id }))]}/>
        <ModelFilter title="Features" placeholder="Features" value={feature}
          onChange={name => { setFeature(name); setLimit(40); }}
          options={[{ value: "", label: "All features" }, ...features.map(name => ({ value: name, label: name }))]}/>
        <ModelFilter title="Minimum context" placeholder="Context" value={context}
          onChange={size => { setContext(size); setLimit(40); }}
          options={[{ value: 0, label: "Any context" },
            ...[32, 64, 128, 256, 512, 1000].map(n => ({ value: n * 1000, label: n + "K+ tokens" }))]}/>
        <button className="subtle" aria-pressed={free} onClick={() => { setFree(!free); setLimit(40); }}>Free only</button>
        <button className="subtle" aria-pressed={added} onClick={() => { setAdded(!added); setLimit(40); }}>Added · {selectedCount}</button>
        <span className="spacer"/>
        <button className="icon" title="Refresh public catalogs" disabled={loading} onClick={() => { setReload(v => v + 1); rankings?.refresh(); }}>
          <RefreshCw className={loading ? "spin" : ""}/>
        </button>
      </div>
      <div className="mlFilters mlSort">
        <span>Sort by</span>
        <ModelFilter<SortField> title="Sort by" placeholder="Name" value={sort} options={[...sortFields]}
          onChange={field => { setSort(field); setDescending(["score", "context", "free"].includes(field)); setLimit(40); }}/>
        <button className="icon" aria-label={"Sort direction, " + direction} title={direction}
          onClick={() => { setDescending(!descending); setLimit(40); }}>{descending ? <ArrowDown/> : <ArrowUp/>}</button>
        <ModelFilter title="Benchmark category" placeholder="Overall score" value={category} options={scores}
          onChange={id => { setCategory(id); setLimit(40); }}/>
        <span className="spacer"/>
        {(count > 0 || category || provider || feature || !!context || added || free) && <button className="icon" title="Clear filters" onClick={reset}><X/></button>}
        <button className="subtle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><SlidersHorizontal/>Filters{count > 0 && " · " + count}</button>
      </div>
      {expanded && <div className="mlLimits">
        {(["rank", "score", "input", "output"] as const).map((field, i) => <label key={field}>
          {["Max. rank (#)", "Min. score (%)", "Max. input ($)", "Max. output ($)"][i]}
          <input type="number" min={field === "rank" ? 1 : 0} max={field === "score" ? 100 : undefined}
            step={field === "rank" ? 1 : "any"} placeholder="Any" value={limits[field]}
            onChange={e => { setLimits({ ...limits, [field]: e.target.value }); setLimit(40); }}/>
        </label>)}
        <p>Scores use the selected BenchLM category, or the share of Bug Hunt Bench’s 105 planted bugs fixed. Costs use base rates per million tokens, the highest listed live rate on Hugging Face, or BenchLM list prices when needed. Missing values sort last and are excluded by limits.</p>
      </div>}
      {rankings?.failed && <p role="status">BenchLM rankings could not refresh. Refresh the catalogs to retry.</p>}
      {issues.map(issue => <p role="alert" key={issue}>{issue}</p>)}
      {failed && <p role="alert">This model change could not be saved.</p>}
      <p role="status" className="mlCount">{loading || checkingProviders ? "Loading catalogs…" : emptyProvider ? <>
        No models are listed for {emptyProvider}. <button type="button" className="secondary" onClick={openProviders}>Manage providers</button>
      </> :
        results.length ? results.length + (results.length === 1 ? " model" : " models") + " · USD per 1M tokens or per hour for deployments" :
        added && !selectedCount ? "Add a model from the full list to see it here." : "No models match these filters."}</p>
      {results.slice(0, limit).map(({ model, active, metrics }) => {
        const chosen = active && included(model, prefs);
        const connection = connections.find(c => c.provider === model.provider && !c.account);
        const manual = connection?.connected && !!connection.gateway?.modelIds?.length;
        const open = !active && editing === model.id;
        const canLogin = !manual && (model.provider === "openrouter" || model.provider === "huggingface" ||
          model.provider === "vercel" && connection?.loginConfigured);
        const recipe = model.provider === "huggingface" && !model.endpointState && recipes.find(r => r.repo === model.modelId);
        const catalogOnly = model.id.startsWith("hf-catalog:");
        const comparison = catalogOnly && recipe ? [recipe.hardware, recipe.rate && rateText(recipe.rate) + "/hour"].filter(Boolean).join(" · ") : describe(metrics, category);
        const subtitle = [names[model.provider], model.source === "sponsored" && "Shared", model.source === "dedicated" && "Dedicated",
          model.provider !== "huggingface" && model.modelId !== model.label && model.modelId, modelContext({ ...model, context: metrics.context }), ...(model.features || []).filter(f => f !== "Free")].filter(Boolean).join(" · ");
        return <div key={model.id}>
          <div className="row mlRow">
            <ProviderLogo provider={model.provider} size={17}/>
            <div className="grow"><strong>{model.label}</strong><RankBadge model={model}/>{model.defenseAccess && <span className="modelCVP" title="CVP · Defense Access">CVP</span>}
              <p>{subtitle}</p>
              {comparison && <p className="mlMetrics">{comparison}</p>}
            </div>
            {isFree(model) && <span className="mpFree">Free</span>}
            {model.endpointState && <span className="hfStatus" data-state={model.endpointState}>{endpointStatus(model.endpointState)}</span>}
            {model.provider === "huggingface" && hubRepo(model.modelId) && <button className="subtle" type="button"
              disabled={controls.hub.busy} onClick={() => void controls.hub.check(model.modelId!)}
              title={"Check local GGUF options for " + model.modelId}>Run locally</button>}
            {recipe && <button className="secondary" disabled={pending || !!recipe.unavailable} onClick={() => controls.deploy(recipe.repo)}
              title={recipe.unavailable || "Review a private Hugging Face endpoint"}>{recipe.unavailable ? "Unavailable" : "Deploy"}</button>}
            {catalogOnly ? null : active ? <button disabled={pending} className={chosen ? "secondary" : "subtle"} aria-pressed={chosen}
              title={(chosen ? "Remove " : "Add ") + model.label + (chosen ? " from picker" : " to picker")}
              onClick={() => change(model)}>{chosen ? <><Check/>Added</> : <><Plus/>Add</>}</button> :
              <button className="subtle" disabled={pending || !connection} aria-expanded={open}
                onClick={() => edit(open ? undefined : model.id)}>{manual ? "Add model" : "Needs key"}</button>}
          </div>
          {open && <form className="provider mlActivate" onKeyDown={e => {
            if (e.key === "Escape") {
              e.preventDefault(); e.stopPropagation();
              if (!pending) {
                e.currentTarget.previousElementSibling?.querySelector<HTMLButtonElement>("button[aria-expanded]")?.focus();
                edit();
              }
            }
          }} onSubmit={e => {
            e.preventDefault();
            const input = e.currentTarget.elements.namedItem("key") as HTMLInputElement | null;
            void activate(model, connection, input?.value.trim() ?? "");
            e.currentTarget.reset();
          }}>
            {login.pending ? <div><p className="grow" role="status">{login.status}</p>
              <button type="button" className="secondary" onClick={login.cancel}>Cancel sign-in</button>
            </div> : <>
            <p>{manual ? "Add this model using your saved " + names[model.provider] + " key." :
              (connection?.connected ? "Replace the saved credential for " : canLogin ? "Sign in or add a key for " : "Save an encrypted key on this device for ") + names[model.provider] + "."}
              {["vercel", "nvidia"].includes(model.provider) && " Inference access is checked on first use."}</p>
            <div>
              {canLogin && <button type="button" className="secondary" disabled={pending}
                onClick={() => void activate(model, connection)}>Sign in</button>}
              {!manual && <input name="key" type="password" autoFocus autoComplete="off" required pattern=".*\S.*" maxLength={4096}
                aria-label={names[model.provider] + " API key"} placeholder={names[model.provider] + " API key"} spellCheck={false}/>}
              <button type="button" disabled={pending} className="subtle" onClick={() => edit()}>Cancel</button>
              <button className="primary" disabled={pending}>{pending ? "Connecting…" : manual ? "Add model" : "Save and add"}</button>
            </div>
            </>}
            {keyError && <p role="alert">{keyError}</p>}
          </form>}
        </div>;
      })}
      {results.length > limit && <button className="subtle mlMore" onClick={() => setLimit(n => n + 40)}>Show more models<ChevronDown/></button>}
    </div>
  </>;
}
