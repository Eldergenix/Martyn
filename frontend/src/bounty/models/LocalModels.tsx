import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, Cloud, Download, FlaskConical, Plus, RefreshCw, X } from "lucide-react";
import { canRun, catalogEntry, localCatalog, makerNames, repoPage, type LocalBenchmarks, type LocalCatalogEntry, type LocalSystem, type LocalTest } from "../../../../source/shared/localModels";
import { localEfforts, type LocalEffort } from "../../../../source/shared/chatSettings";
import { useChatSettings } from "../chat/chatSettings";
import type { Connection, NullwrightBridge } from "../../../../source/shared/nullwright";
import { ProviderLogo } from "../ProviderLogo";
import { message } from "../reports";
import { installedAs, toggleLocal, useAddedLocal } from "./localCatalog";
import { HubInstaller, type HubControls } from "./HubInstaller";
import { MakerLogo } from "./MakerLogo";

type Props = { controls: HubControls; bridge: NullwrightBridge; info: Connection | undefined; update: (next: Connection) => void };
type Scores = Record<string, LocalBenchmarks | "failed">;

/** Settings → Providers → Local: models on this computer, and open models worth installing. */
export function LocalModels({ controls, bridge, info, update }: Props) {
  const added = useAddedLocal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [system, setSystem] = useState<LocalSystem>();
  const [scores, setScores] = useState<Scores>({});
  const [open, setOpen] = useState<LocalCatalogEntry>();
  const [prefs, setPrefs] = useChatSettings(bridge);
  // Test model results by model id: "running" while a test runs.
  const [tests, setTests] = useState<Record<string, LocalTest | "running" | { error: string }>>({});
  function test(id: string) {
    if (tests[id] === "running") { void bridge.cancelLocalTest(id).catch(() => undefined); return; }
    setTests(old => ({ ...old, [id]: "running" }));
    bridge.testLocalModel(id).then(result => setTests(old => ({ ...old, [id]: result })))
      .catch(err => setTests(old => ({ ...old, [id]: { error: message(err) } })));
  }
  const installed = info?.models ?? [];
  useEffect(() => {
    let active = true;
    bridge.localSystem().then(value => { if (active) setSystem(value); }).catch(err => { if (active) setError(message(err)); });
    for (const entry of localCatalog) bridge.localBenchmarks(entry.id)
      .then(data => { if (active) setScores(old => ({ ...old, [entry.id]: data })); })
      .catch(() => { if (active) setScores(old => ({ ...old, [entry.id]: "failed" })); });
    return () => { active = false; };
  }, [bridge]);
  // Places among the catalog models BenchLM ranks, best first.
  const ranked = localCatalog.flatMap(entry => {
    const data = scores[entry.id];
    return data && data !== "failed" && data.rank ? [{ id: entry.id, position: data.rank.position }] : [];
  }).sort((a, b) => a.position - b.position);
  const place = (id: string) => { const at = ranked.findIndex(item => item.id === id); return at < 0 ? undefined : at + 1; };

  async function refresh() {
    setBusy(true); setError("");
    try { update(await bridge.refresh("local")); }
    catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  function toggle(id: string) {
    if (!toggleLocal(id)) setError("Could not save this choice. Check the app's storage and try again.");
  }
  return <div className="group localModels">
    <header><h2>Local</h2><p>Models on this computer from Muse Inference, Ollama, LM Studio, llama.cpp or MLX, which Martyn starts
      when you pick one, and from vLLM or Jan while they run. They appear in the model picker on their own. The models run
      on this computer, so their replies have no usage bill. Cloud tools such as web lookups still go online, and some are billed,
      unless Private mode is on.</p></header>
    <section className="provider">
      <div className="row">
        <ProviderLogo provider="local"/>
        <div className="grow"><strong>On this computer</strong><p>{info?.detail ?? "Looking for local models…"}</p></div>
        {installed.length > 0 && <Check className="ok" aria-label="Available"/>}
        <button className="icon" disabled={busy} title="Look for local models again" aria-label="Look for local models again"
          onClick={() => void refresh()}><RefreshCw className={busy ? "spin" : ""}/></button>
      </div>
      {installed.length > 0 && <ul className="localList" aria-label="Installed local models">
        {installed.map(model => {
          const entry = catalogEntry(model.modelId ?? model.label);
          const result = tests[model.id];
          return <li key={model.id}>
            {entry ? <MakerLogo maker={entry.maker} size={18}/> : <ProviderLogo provider="local" size={18}/>}
            <div className="grow"><strong>{model.label}</strong><small>{model.description}</small>
              {result === "running" ? <small role="status">Testing: starting the model if needed, then asking it to call a test tool…</small>
                : result && "error" in result ? <small role="alert" className="localWarn">{result.error}</small>
                : result && <small role="status" className={result.tools ? "localPass" : "localWarn"}>
                  {result.tools ? "Passed. " : "Check failed. "}{result.detail}
                  {" "}Reply in {result.replySeconds} s{result.startSeconds >= 1 ? ", after " + result.startSeconds + " s to start" : ""}.</small>}
            </div>
            <button type="button" className="secondary" onClick={() => test(model.id)}
              title={result === "running" ? "Stop the test" : "Send a made-up chat that asks for one tool call. No tool runs and none of your chats are sent."}>
              {result === "running" ? <><X aria-hidden="true"/>Stop</> : <><FlaskConical aria-hidden="true"/>Test model</>}</button>
          </li>;
        })}
      </ul>}
      {error && <p role="alert">{error}</p>}
      <label className="row localEffort"><div className="grow"><strong>Reasoning effort</strong>
        <p>Auto uses Low for faster Glimmer 1.5 replies and the model default elsewhere. Choose Model default for Glimmer’s full reasoning effort.</p></div>
        <select value={prefs?.localEffort ?? "default"} disabled={!prefs}
          onChange={e => { setError(""); setPrefs({ localEffort: e.target.value as LocalEffort }).catch(err => setError(message(err))); }}>
          {localEfforts.map(value => <option key={value} value={value}>{value === "default" ? "Auto" : value === "model" ? "Model default" : value[0]!.toUpperCase() + value.slice(1)}</option>)}
        </select>
      </label>
    </section>
    <HubInstaller {...controls}/>
    <section className="provider localCatalog">
      <header><h3>Models you can install</h3><p>Choose a model to see its benchmarks and original weights.
        Check fit looks up GGUF downloads for this computer. Deploy opens a review of inference options.</p></header>
      <ul aria-label="Local models to install">
        {localCatalog.map(entry => {
          const present = installedAs(entry, installed);
          const chosen = added.includes(entry.id);
          const fit = system ? canRun(entry, system) : undefined;
          const data = scores[entry.id];
          const rank = data && data !== "failed" ? data.rank : undefined;
          return <li key={entry.id} data-fits={fit ? String(fit.ok) : undefined}>
            <MakerLogo maker={entry.maker}/>
            <div className="grow">
              <div className="localName">
                <button type="button" className="localTitle" aria-haspopup="dialog" onClick={() => setOpen(entry)}
                  title={"Benchmarks and details for " + entry.name}>{entry.name}</button>
                {rank && <button type="button" className="rankBadge" aria-haspopup="dialog" onClick={() => setOpen(entry)}
                  aria-label={"BenchLM rank " + rank.position + " of " + rank.total + ", benchmarks for " + entry.name}
                  title={"BenchLM rank " + rank.position + " of " + rank.total + " public models" + (place(entry.id) ? " · " + ordinal(place(entry.id)!) + " in this list" : "")}>
                  #{rank.position}</button>}
              </div>
              <small>{entry.bestFor}</small>
              <small className="localFacts">{makerNames[entry.maker]} · {entry.size} · {entry.memory} · {entry.speed}</small>
              {fit && !present && (!fit.ok ? <small className="localWarn">{fit.reason}</small> : fit.note && <small>{fit.note}</small>)}
            </div>
            {present ? <span className="hfStatus" data-state="running">Installed</span> : <>
              {fit && !fit.ok && <button type="button" className="secondary" title={fit.reason}
                onClick={() => controls.deploy(entry.repo)}><Cloud aria-hidden="true"/>Deploy</button>}
              <button type="button" className="secondary" disabled={controls.hub.busy} onClick={() => void controls.hub.check(entry.repo)}
                title={"Check GGUF downloads for " + entry.repo} aria-label={"Check fit for " + entry.name}>
                <Download aria-hidden="true"/>{fit && !fit.ok ? "Other sizes" : "Check fit"}</button>
              <button type="button" className="secondary" aria-pressed={chosen} onClick={() => toggle(entry.id)}
                title={chosen ? "Remove from the model picker" : "Add to the model picker"}>
                {chosen ? <><Check aria-hidden="true"/>In picker</> : <><Plus aria-hidden="true"/>Add to picker</>}
              </button>
            </>}
          </li>;
        })}
      </ul>
    </section>
    {open && <LocalModelDialog entry={open} bridge={bridge} data={scores[open.id]} system={system} place={place(open.id)} ranked={ranked.length}
      installed={!!installedAs(open, installed)} close={() => setOpen(undefined)}
      retry={() => { setScores(old => { const { [open.id]: _, ...rest } = old; return rest; });
        bridge.localBenchmarks(open.id).then(value => setScores(old => ({ ...old, [open.id]: value })))
          .catch(() => setScores(old => ({ ...old, [open.id]: "failed" }))); }}/>}
  </div>;
}

const ordinal = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");

function LocalModelDialog({ entry, bridge, data, system, place, ranked, installed, close, retry }: {
  entry: LocalCatalogEntry; bridge: NullwrightBridge; data: LocalBenchmarks | "failed" | undefined; system: LocalSystem | undefined;
  place: number | undefined; ranked: number; installed: boolean; close: () => void; retry: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [linkError, setLinkError] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const fit = system && canRun(entry, system);
  function link(url: string, title: string) {
    return <a href={url} onClick={e => {
      e.preventDefault();
      setLinkError(false);
      bridge.openLocalLink(url).catch(() => setLinkError(true));
    }}>{title}<ArrowUpRight/></a>;
  }
  const benchlm = !!entry.benchlm;
  return <dialog ref={dialog} className="rankDialog localDialog" aria-labelledby="localTitle" onClose={close}
    onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
    <header>
      <MakerLogo maker={entry.maker} size={28}/>
      <div className="grow"><p>{makerNames[entry.maker]} · Open weights · {entry.license.name}</p><h1 id="localTitle">{entry.name}</h1></div>
      <button className="icon" aria-label="Close model details" onClick={() => dialog.current?.close()}><X/></button>
    </header>
    <div className="rankBody">
      <p>{entry.bestFor}.{entry.note ? " " + entry.note : ""}</p>
      <div className="localSpecs">
        <div><small>Size</small><b>{entry.size}</b></div>
        <div><small>4-bit download</small><b>{entry.memory}</b></div>
        <div><small>Speed</small><b>{entry.speed}</b></div>
        <div><small>This computer</small><b>{installed ? "Installed" : !fit ? "Checking…" : fit.ok ? "Can run it" : "Can't run it"}</b></div>
      </div>
      {fit && !installed && (!fit.ok ? <p className="localWarn">{fit.reason}</p> : fit.note && <p>{fit.note}</p>)}
      <h2>Download</h2>
      <div className="rankResult">
        <div>{link(repoPage(entry), entry.repo)}<p>Official weights on Hugging Face · {link(entry.license.url, entry.license.name)}</p></div>
      </div>
      <h2>Ranking</h2>
      {data === undefined ? <p role="status">Loading benchmark scores…</p> :
        data === "failed" ? <div className="inlineAlert"><p role="alert">Benchmark details unavailable.</p>
          <button className="secondary" onClick={retry}><RefreshCw aria-hidden="true"/>Retry</button></div> : <>
        {data.rank ? <div className="localRank">
          <b>#{data.rank.position}</b><span>of {data.rank.total} public models on BenchLM, with an overall score of {data.rank.score}
            {data.rank.estimated ? ", estimated from partial results" : ""}.
            {place ? " " + ordinal(place) + " of the " + ranked + " ranked models in this list." : ""}</span>
        </div> : <p>{benchlm ? "BenchLM lists this model without an overall rank." : "BenchLM hasn't ranked this model yet. These are the results its maker published."}</p>}
        {data.categories.length > 0 && <>
          <h2>Categories</h2>
          {data.categories.map(c => <div className="rankCategory" key={c.name}>
            <span>{c.name}</span><div><div style={{ width: c.score + "%" }}/></div>
            <b>{c.score}%</b><small>{c.rank ? "#" + c.rank + (c.total ? " / " + c.total : "") : "—"}</small>
          </div>)}
        </>}
        <h2>Benchmark scores</h2>
        {data.results.map(b => <div className="rankResult" key={b.category + b.name}>
          <div>{b.source ? link(b.source.url, b.name) : b.name}
            <p>{[b.category, b.verification].filter(Boolean).join(" · ")}</p>
          </div><b>{b.value}</b>
        </div>)}
        {!data.results.length && <p>No individual results published.</p>}
      </>}
    </div>
    <footer>
      {benchlm ? link("https://benchlm.ai/models/" + entry.benchlm, "Data from BenchLM.ai") : entry.reported && link(entry.reported.source.url, "Data from the " + entry.reported.source.label)}
      {data && data !== "failed" && data.updated && <span>{data.updated}</span>}
      <span className="spacer"/>
      {benchlm && link("https://benchlm.ai/api/data/benchmarks?model=" + entry.benchlm, "Sources")}
      {benchlm && link("https://creativecommons.org/licenses/by-nc/4.0/", "CC BY-NC 4.0")}
      {linkError && <p role="alert">Could not open this link.</p>}
    </footer>
  </dialog>;
}
