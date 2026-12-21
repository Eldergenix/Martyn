import { useEffect, useMemo, useState } from "react";
import { BookOpen, Check, ChevronRight, Search, Users, Workflow, X } from "lucide-react";
import { ThinkingOrb } from "thinking-orbs";
import { briefLayout, journalMemory, readerKey, sourceKey } from "./literatureReview";
import { names, type JournalIndex, type Model, type SourceExcerpt, type NullwrightBridge } from "../../../../source/shared/nullwright";
import { isFree, modelEffort, useCouncilChoice, useSubAgentChoice } from "../models/selection";
import { ModelPicker } from "../ModelPicker";
import { eligible, maxWorkers, subAgentModel, swarmCalls } from "./swarm";
import { ProviderLogo } from "../ProviderLogo";
import { searchVault } from "../vault/store";
import { message } from "../reports";
import { requestText, type RequestOptions } from "./requests";
import type { Turn } from "./history";

type Props = {
  threadEffort?: string; turns: Turn[];
  options: RequestOptions; model: Model; models: Model[]; draft: string; notes: string;
  bridge: NullwrightBridge; manageModels: () => void; submit: (options: RequestOptions) => void; cancel: () => void;
};

export function Review({ threadEffort, options, models, model, draft, notes, bridge, manageModels, submit, cancel, turns }: Props) {
  const research = options.kind === "Research", council = options.kind === "Council";
  const swarm = options.kind === "Swarm";
  const supported = eligible;
  const candidatesForSwarm = swarm ? models.filter(supported) : [];
  // Starts from the sub-agent chosen in the model selector. A change here applies to this run only.
  const choice = useSubAgentChoice();
  const [workerId, setWorkerId] = useState(() => subAgentModel(candidatesForSwarm, model, choice)?.id);
  const [size, setSize] = useState("3");
  const worker = candidatesForSwarm.find(m => m.id === workerId);
  const calls = swarmCalls(Number(size));
  const resume = options.resumeId ? turns.at(-1) : undefined;
  const [readPapers, setReadPapers] = useState(!!resume);
  const [sourcesOnly, setSourcesOnly] = useState(resume?.journal?.sourcesOnly ?? false);
  const [fresh, setFresh] = useState(false);
  const [sections, setSections] = useState("");
  const [query, setQuery] = useState(draft.trim().slice(0, 220));
  const [candidates, setCandidates] = useState<SourceExcerpt[]>([]);
  const [selected, setSelected] = useState<SourceExcerpt[]>(options.sources);
  // Starts from the council members chosen in the model selector. The chair is the selected model.
  const savedCouncil = useCouncilChoice();
  const [members, setMembers] = useState<Model[]>(() => [model, ...savedCouncil
    .map(id => models.find(m => m.id === id)).filter((m): m is Model => !!m && m.id !== model.id)].slice(0, 4));
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(research && !resume);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!research || resume) return;
    let alive = true;
    void searchVault(draft).then(rows => {
      if (!alive) return;
      setCandidates(rows);
      if (!rows.length) setNotice("No matching vault notes. Search journal indexes or change keywords.");
    }).catch(e => { if (alive) setNotice(message(e)); }).finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [draft, research, resume]);
  async function lookup(index?: JournalIndex) {
    setBusy(true); setNotice("");
    try {
      const rows = index ? await bridge.literature(query, index) : await searchVault(query);
      setCandidates(rows);
      if (!rows.length) setNotice("No matches. Try another search.");
    } catch (err) { setNotice(message(err)); }
    finally { setBusy(false); }
  }
  const seen = new Set<string>();
  const choices = [...selected, ...candidates].filter(row => {
    const key = sourceKey(row);
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
  const journals = selected.filter(row => row.index).length;
  const separate = research && readPapers && journals > 0;
  const key = readerKey(model, modelEffort(model, threadEffort));
  const previous = research && !resume ? turns.findLast(t => !t.inherited && t.kind === "Research" && t.sources?.some(s => s.index)) : undefined;
  const memory = useMemo(() => separate && !resume ? journalMemory(turns, selected, key) : undefined,
    [separate, resume, turns, selected, key]);
  const readings = fresh ? [] : resume?.readings ?? memory?.readings ?? [];
  const citationHint = resume?.journal?.citationHint ?? memory?.citationHint ?? false;
  const journal = { readerKey: key, sourcesOnly, citationHint };
  const readerCalls = separate ? journals - readings.length : 0;
  const focused = separate && sourcesOnly;
  let overflow = "";
  if (separate) {
    try {
      briefLayout(selected, resume?.prompt ?? draft.trim(), requestText("", { ...options, sources: selected }), citationHint);
    } catch (err) { overflow = message(err); }
  }
  const count = members.length * 2 + 1;
  const memberName = (m: Model) => names[m.provider] + " · " + m.label;
  return <section className="nwReview" data-research={research} aria-label="Review request">
    <header>{swarm ? <Workflow/> : council ? <Users/> : <BookOpen/>}<strong>{swarm ? "Configure Swarm" : council ? "Assemble a council" : research ? "Review research sources" : "Review before sending"}</strong>
      <span className="spacer"/><button className="icon" onClick={cancel} title="Cancel request"><X/></button></header>
    <div className="reviewBody">
      {swarm ? <>
        <div className="swarmConfig">
          <span>Orchestrator</span><strong>{memberName(model)}</strong>
          <span>Sub-agent model</span>
          {worker ? <ModelPicker worker model={worker} models={candidatesForSwarm} select={setWorkerId} settings={manageModels}/> : <span>No eligible models</span>}
          <label htmlFor="workers">Sub-agents</label>
          <div className="actions"><input id="workers" type="number" min={1} max={maxWorkers} step={1}
            value={size} onChange={e => setSize(e.target.value)}/><small>1–500 · Four at a time</small></div>
        </div>
        {(!supported(model) || !worker) && <p role="alert">Choose a connected general-purpose chat model for each role. Shared credits are unavailable for Swarm.</p>}
        {!calls && <p role="alert">Enter a whole number from 1 to 500.</p>}
        <p>The orchestrator plans the review and combines the replies. Both models receive recent chat text{notes && " and project memory"}. No tools or external actions.</p>
        {!!calls && <p>{Number(size)} independent {Number(size) === 1 ? "review" : "reviews"} and {calls - Number(size)} orchestrator calls. Each call can incur charges or use subscription limits. Stopping cancels remaining work.</p>}
      </> : <p>{council ? "Each model gets the conversation, project memory and peer responses. The first model writes the final answer. Each request can incur usage." :
        "Send " + new Intl.ListFormat("en").format([!focused && "recent messages", !focused && notes && "project memory", research && "the checked excerpts"].filter(Boolean) as string[]) + " to " + memberName(model) + "?"}</p>}
      {notes && !focused && <details><summary>Project memory</summary><p>{notes}</p></details>}
      {options.kind === "Artifact" && <>
        <label className="artifactSections">Required sections (optional)
          <input maxLength={400} value={sections} onChange={e => setSections(e.target.value)}
            placeholder="Summary, Decisions, Next steps"/>
        </label>
        <small>Separate headings with commas. Martyn reads the saved document back and checks the title, body and each section. Review the facts yourself.</small>
      </>}
      {options.skill && <details open><summary>/{options.skill.name}</summary><p>{options.skill.instructions}</p></details>}
      {council && <>
        <label className="search"><Search/><input placeholder="Find a council member" value={search} onChange={e => setSearch(e.target.value)}/></label>
        {models.length < 2 && <p>Add another chat model in Settings to use the council.</p>}
        {[...members, ...models.filter(m => !members.some(p => p.id === m.id) && memberName(m).toLowerCase().includes(search.trim().toLowerCase()))].slice(0,32).map(m =>
          <label className="reviewOption" key={m.id}>
            <input type="checkbox" disabled={m.id === model.id || (!members.includes(m) && members.length >= 4)}
              checked={members.includes(m)} onChange={e => setMembers(e.target.checked ? [...members,m] : members.filter(x => x.id !== m.id))}/>
            <ProviderLogo provider={m.provider} size={16}/><span>{memberName(m)}</span>{isFree(m) && <small className="mpFree">Free</small>}{m.id === model.id && <small>Chair</small>}
          </label>)}
      </>}
      {research && <>
        {resume ? <section className="jrLookup">
          <strong>Resume journal review</strong><p>{resume.prompt}</p>
          <small>The last request may have reached the provider. Continuing can incur another charge. Your current draft stays untouched.</small>
        </section> : <section className="jrLookup" aria-label="Research tools">
          <label className="search"><Search/><input aria-label="Source keywords" placeholder="Search titles, authors or DOI"
            maxLength={300} value={query} onChange={e => setQuery(e.target.value)}/></label>
          <div className="jrButtons">
            <button className="secondary" disabled={busy || !query.trim()} onClick={() => void lookup()}>Vault</button>
            {previous && <button className="secondary" disabled={busy} onClick={() => {
              setCandidates(previous.sources!.filter(s => s.index)); setNotice("Saved records from this conversation. Search an index to refresh them.");
            }}>Last papers</button>}
            {(["Crossref", "OpenAlex"] as const).map(index =>
              <button key={index} className="secondary" disabled={busy || !query.trim()} onClick={() => void lookup(index)}>
                <BookOpen/>{index}
              </button>)}
          </div>
          <small>Only the selected index receives your search terms. Choose up to six sources.</small>
        </section>}
        {journals > 0 && <label className="reviewOption jrReaders">
          <input type="checkbox" checked={readPapers} disabled={!!resume} onChange={e => setReadPapers(e.target.checked)}/>
          <span>Review journal records separately
            <small>Each reader sees one record. Readers and writer use {model.label} without tools. Usage charges may apply.</small>
            {separate && <small role="status">{readings.length} of {journals} notes {resume ? "saved" : "reused"} · {readerCalls} new {readerCalls === 1 ? "reading" : "readings"} · 1 brief</small>}
          </span>
        </label>}
        {separate && <>
          {!!memory?.readings.length && <label className="reviewOption">
            <input type="checkbox" checked={fresh} onChange={e => setFresh(e.target.checked)}/>
            <span>Read everything again<small>Skip saved notes from this model and conversation.</small></span>
          </label>}
          {citationHint && <p>The previous brief had citation errors. The writer will get a reminder with the allowed source numbers.</p>}
          <label className="reviewOption">
            <input type="checkbox" checked={sourcesOnly} onChange={e => setSourcesOnly(e.target.checked)}/>
            <span>Limit the writer to this request<small>Exclude prior messages and project memory. Keep the question, selected sources and reader notes.</small></span>
          </label>
        </>}
        {busy && <p role="status" className="actions"><ThinkingOrb size={20} state="searching" aria-hidden/>Searching…</p>}
        {overflow ? <p role="alert">{overflow}</p> : notice && <p role="status">{notice}</p>}
        {choices.map(row => {
          const checked = selected.some(s => sourceKey(s) === sourceKey(row));
          return <div className="sourceChoice" key={sourceKey(row)} data-checked={checked}>
            <label className="reviewOption">
              <input type="checkbox" checked={checked} disabled={!!resume || (!checked && selected.length >= 6)}
                onChange={e => setSelected(e.target.checked ? [...selected,row] : selected.filter(s => sourceKey(s) !== sourceKey(row)))}/>
              <span>{checked && <b>[{selected.findIndex(s => sourceKey(s) === sourceKey(row)) + 1}] </b>}{row.title}
                <small>{[row.index ?? "Vault",row.journal,row.year].filter(Boolean).join(" · ")}</small>
              </span>
            </label>
            <details><summary>View record <ChevronRight/></summary>
              {row.authors && <p>{row.authors}</p>}<p>{row.text}</p>
              {row.url && <small>{row.url}</small>}</details>
          </div>;
        })}
      </>}
    </div>
    <footer className="actions"><small>{swarm ? "Text only" : council ? members.length + " of 4 models" : research ? selected.length + " selected" : "One request"}</small>
      <span className="spacer"/><button className="subtle" onClick={cancel}>Cancel</button>
      <button className="primary" disabled={busy || !!overflow || (swarm && (!calls || !worker || !supported(model))) || (council && members.length < 2) || (research && !selected.length)}
        onClick={() => submit({ ...options, sources:selected, council:members, reviewPapers: separate ? { journal, readings } : undefined,
          ...(options.kind === "Artifact" && { requiredSections: [...new Set(sections.split(",").map(s => s.trim()).filter(Boolean))] }),
          ...(swarm && worker && { swarm: { worker, count:Number(size) } }) })}><Check/>{swarm ? calls ? "Approve " + calls + " calls" : "Approve" : council ? "Approve " + count + " calls" : separate ? "Approve " + (readerCalls+1) + (readerCalls ? " calls" : " call") : "Approve and send"}</button>
    </footer>
  </section>;
}
