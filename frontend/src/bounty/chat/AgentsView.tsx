import { useEffect, useRef, useState } from "react";
import { Bot, Boxes, Check, ChevronRight, Folder, GitBranch, Library, ListChecks, Network, Orbit, Plus,
  RefreshCw, Search, SlidersHorizontal, Terminal, Users, Workflow, X, type LucideIcon } from "lucide-react";
import { hookEvents, type AgentAction, type AgentHook, type AgentMode, type AgentOptions, type AgentState } from "../../../../source/shared/agentRun";
import { workflowLabels, workflowModes } from "../../../../source/shared/agentWorkflow";
import type { LibraryCatalog, LibrarySource } from "../../../../source/shared/agentLibrary";
import type { Model, NullwrightBridge } from "../../../../source/shared/nullwright";
import { Button } from "../ui/Button";
import { message } from "../reports";
import { Instructions } from "./agents/Instructions";
import { Overnight } from "./agents/Overnight";
import { Learning } from "./agents/Learning";
import { Runs } from "./agents/Runs";
import "./agentsView.css";

const pages = { setup: "Setup", library: "Library", runs: "Runs", learning: "Learning", overnight: "Overnight" };
type Page = keyof typeof pages;
type Props = {
  bridge: NullwrightBridge; scope: string; thread: string; models: Model[]; model?: Model;
  runRestriction: string;
  initial?: AgentOptions; tab?: Page; close(): void; choose(options: AgentOptions): void; fork(run: string): void;
};
const modes: AgentMode[] = ["solo", "freehand", ...workflowModes];
const labels = { solo: "Solo", freehand: "Freehand", ...workflowLabels };
const descriptions: Record<AgentMode, [LucideIcon, string]> = {
  solo: [Bot, "One agent can track tasks, use tools and save lessons for later runs."],
  freehand: [Terminal, "The model guides its own workflow with a smaller set of tools, memory and a budget."],
  team: [Users, "An engineer and test designer work in parallel. A solver combines their findings and a reviewer checks the result."],
  swarm: [Boxes, "Four workers check inputs, edge cases, interruptions and compatibility in parallel. A solver and reviewer finish the task."],
  orchestrator: [Workflow, "A manager assigns up to three questions to specialists. A solver and reviewer use their evidence."],
  council: [Orbit, "Three agents propose answers, then rank all three. A chair weighs the evidence and resolves disagreements."],
  research: [Search, "Two agents look for supporting and conflicting evidence. A fact checker reviews citations before the final brief."],
  sage: [ListChecks, "A planner and solver prepare a change. A challenger tests an edge case and a critic grades the result against the evidence."],
  neuromas: [Network, "Workers send their results to specific nodes in the next layer. An aggregator combines the final messages."],
};

export function AgentsView({ bridge, scope, thread, models, model, initial, tab, close, choose, fork, runRestriction }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [page, open] = useState<Page>(tab ?? "setup");
  const [options, setOptions] = useState<AgentOptions>(initial ?? { mode: "solo", coding: false });
  const [state, setState] = useState<AgentState>();
  const [catalog, setCatalog] = useState<LibraryCatalog>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [retry, refresh] = useState(0);
  const running = state?.runs.some(run => run.status === "running");
  const skills = options.skills ?? [];
  const showSetup = page === "setup" || page === "library";
  const canUse = !!model && model.source !== "sponsored" && !model.id.startsWith("sponsored:");
  const choices = models.filter(m => m.source !== "sponsored" && !m.id.startsWith("sponsored:"));
  const update = (patch: Partial<AgentOptions>) => setOptions(current => ({ ...current, ...patch }));
  useEffect(() => { dialog.current?.showModal(); }, []);

  // Refresh only while a run is active. A read started before an action must never replace its result.
  useEffect(() => {
    if (busy) return;
    let active = true;
    let timer: number;
    async function load() {
      try {
        const data = await bridge.agentState(scope, thread);
        if (!active) return;
        setState(data);
        if (data.runs.some(run => run.status === "running")) timer = window.setTimeout(load, 2500);
      } catch (err) { if (active) setError(message(err)); }
    }
    if (!state || running || page === "runs" || page === "learning") void load();
    return () => { active = false; window.clearTimeout(timer); };
  }, [bridge, scope, thread, busy, retry, running, page]);

  const needLibrary = page === "library" || !!skills.length;
  useEffect(() => {
    if (!needLibrary || catalog) return;
    let active = true;
    void bridge.agentLibrary(scope).then(list => { if (active) setCatalog(list); })
      .catch(err => { if (active) setError(message(err)); });
    return () => { active = false; };
  }, [bridge, scope, needLibrary, catalog, retry]);

  async function perform(label: string, work: () => Promise<void>) {
    if (busy) return false;
    setBusy(label); setError("");
    try { await work(); return true; }
    catch (err) { setError(message(err)); return false; }
    finally { setBusy(""); }
  }
  function act(action: AgentAction) {
    const title = action.type === "train" ? action.action === "train" ? "Training locally…" : "Preparing examples…"
      : action.type === "lesson" && action.model ? "Evaluating pinned checks…" : "Saving…";
    return perform(title, async () => setState(await bridge.agentState(scope, thread, action)));
  }
  function install(source: LibrarySource, plugin?: string) {
    return perform("Importing " + (plugin ?? source) + "…", async () => setCatalog(await bridge.agentLibrary(scope, source, plugin)));
  }
  const problem = runRestriction ? runRestriction : !canUse ? "Select a connected, non-sponsored model in chat."
    : options.askAdvisor && !options.advisor ? "Choose an advisor under Models."
    : options.coding && !state?.folder ? "Choose a Git folder from the chat’s Project menu."
    : options.mode === "sage" && !options.verifier?.trim() ? "Add a verification command for SAGE."
    : options.hooks?.some(hook => !hook.command.trim()) ? "Complete or remove the empty hook."
    : catalog && skills.some(id => !catalog.items.some(item => item.id === id)) ? "Remove unavailable instructions in Setup." : "";
  return <dialog ref={dialog} className="agentsView" aria-label="Agents" onClose={close}>
    <header className="avHeader">
      <h2>Agents</h2>
      <div className="segments" role="group" aria-label="Agent views">
        {(Object.keys(pages) as Page[]).map(id => <button type="button" key={id} aria-pressed={page === id} onClick={() => open(id)}>
          {pages[id]}{id === "runs" && running && <span className="avLive" aria-label="Running"/>}
        </button>)}
      </div>
      <button type="button" className="icon" aria-label="Close agents" onClick={close}><X/></button>
    </header>
    <div className="avBody" key={page}>
      {page === "setup" ? <Setup options={options} update={update} model={model} choices={choices} folder={state?.folder}
        catalog={catalog} browse={() => open("library")}/> :
        page === "library" ? catalog && <Instructions bridge={bridge} scope={scope} catalog={catalog} install={install}
          selected={skills} select={skills => update({ skills })} busy={!!busy}/> :
        state && (page === "overnight" ? <Overnight bridge={bridge} scope={scope} thread={thread} models={models} model={model}
          state={state} open={open} runRestriction={runRestriction}/> :
          page === "runs" ? <Runs modelLabel={id => models.find(m => m.id === id)?.label ?? id} state={state} act={act} busy={!!busy} fork={fork} labels={labels} setup={() => open("setup")}/> :
          <Learning state={state} act={act} busy={!!busy} model={canUse ? model : undefined}/>)}
      {page !== "setup" && !(page === "library" ? catalog : state) && !error && <p className="avEmpty" role="status">Loading {pages[page].toLowerCase()}…</p>}
    </div>
    {error && <div className="avFooter"><p role="alert" className="grow">{error}</p>
      <Button size="small" icon={RefreshCw} disabled={!!busy} onClick={() => { setError(""); setState(undefined); setCatalog(undefined); refresh(v => v + 1); }}>Refresh</Button>
    </div>}
    {(busy || showSetup) && <footer className="avFooter">
      <p className="grow" role="status">{busy || problem || [labels[options.mode], options.coding ? "Isolated coding" : "Read only",
        skills.length + " of 4 instructions"].join(" · ")}</p>
      {showSetup && <Button variant="primary" disabled={!!busy || !!problem || !state || (!!skills.length && !catalog)}
        onClick={() => choose(options)}>Use for next message</Button>}
    </footer>}
  </dialog>;
}

type SetupProps = {
  options: AgentOptions; update(patch: Partial<AgentOptions>): void; choices: Model[]; model?: Model;
  folder?: string; catalog?: LibraryCatalog; browse(): void;
};
function Setup({ options, update, choices, model, folder, catalog, browse }: SetupProps) {
  const { mode, coding, skills = [], workers = [], hooks = [] } = options;
  const single = mode === "solo" || mode === "freehand";
  const readOnly = mode === "council" || mode === "research";
  function select(mode: AgentMode) {
    const sandbox = mode === "sage" || (coding && mode !== "council" && mode !== "research");
    update({ mode, coding: sandbox, askAdvisor: false, ...(!sandbox && { verifier: undefined }), ...(mode !== "neuromas" && { dimensions: undefined }),
      ...((mode === "solo" || mode === "freehand") && { workers: [] }) });
  }
  const label = (id: string) => choices.find(m => m.id === id)?.label ?? id;
  return <div className="avSplit">
    <div className="avList" role="group" aria-label="Workflow">
      {modes.map(id => {
        const Icon = descriptions[id][0];
        return <button type="button" key={id} aria-pressed={mode === id} onClick={() => select(id)}>
          <Icon aria-hidden/><span>{labels[id]}</span>{mode === id && <Check aria-hidden/>}
        </button>;
      })}
    </div>
    <div className="avPane" key={mode}>
      <h2>{labels[mode]}</h2><p>{descriptions[mode][1]}</p>
      {mode === "neuromas" && <label className="avField">Hidden layers
        <select value={(options.dimensions ?? [2, 2]).join(",")} onChange={e => update({ dimensions: e.target.value.split(",").map(Number) })}>
          <option value="1,1">1 → 1 · 3 agents</option><option value="2,2">2 → 2 · 5 agents</option><option value="2,2,2">2 → 2 → 2 · 7 agents</option>
        </select>
      </label>}
      <section>
        <div className="avRow"><strong>Workspace</strong><span className="spacer"/>
          {!readOnly && <label className="avRow"><input type="checkbox" disabled={mode === "sage"} checked={coding}
            onChange={e => update({ coding: e.target.checked, ...(!e.target.checked && { verifier: undefined }) })}/>Isolated coding</label>}
        </div>
        <p className="avRow"><Folder aria-hidden/><bdi>{folder ?? "No folder selected"}</bdi></p>
        {coding ? <>
          <label className="avField">Isolation
            <select value={options.sandbox ?? "docker"} onChange={e => update({ sandbox: e.target.value as AgentOptions["sandbox"] })}>
              <option value="docker">Offline Docker</option><option value="vm">Linux VM pool</option>
            </select>
          </label>
          <p>{options.sandbox === "vm" && "Linux VMs include BusyBox and Python 3.13. "}Uses committed files at HEAD. Review the patch in Runs before applying it.</p>
          {mode === "sage" && <p>Review the plan before the solver starts.</p>}
          {options.verifier?.trim() && <p>A failed check can trigger one additional repair attempt.</p>}
          <label className="avField">Verification command{mode !== "sage" && " (optional)"}
            <input dir="ltr" type="text" placeholder="npm test" value={options.verifier ?? ""} maxLength={2000}
              onChange={e => update({ verifier: e.target.value || undefined })}/>
          </label>
        </> : <p>{folder ? "Agents can read files in this folder." : "Choose a folder from the chat’s Project menu to include local files."}</p>}
      </section>
      <section>
        <details className="avFold" open={!!options.askAdvisor || undefined}>
          <summary><SlidersHorizontal aria-hidden/><strong>Models</strong><small>{model?.label ?? "Select in chat"}</small></summary>
          <p>The chat model leads. Each model you add may receive the task and project context and incur separate charges.</p>
          {!single && <>
            <label className="avField">Workers
              <select disabled={workers.length >= 4} value="" onChange={e => update({ workers: [...workers, e.target.value] })}>
                <option value="" disabled>{workers.length ? "Add a worker model" : "Use the lead model"}</option>
                {choices.filter(m => m.id !== model?.id && !workers.includes(m.id)).map(m => <option key={m.id} value={m.id}>{m.label} · {m.provider}</option>)}
              </select>
            </label>
            {workers.map(id => <Removable key={id} name={label(id)} remove={() => update({ workers: workers.filter(w => w !== id) })}/>)}
          </>}
          <label className="avField">Advisor
            <select value={options.advisor ?? ""} onChange={e => update({ advisor: e.target.value || undefined })}>
              <option value="">No extra model</option>
              {choices.map(m => <option key={m.id} value={m.id}>{m.label} · {m.provider}</option>)}
            </select>
          </label>
          {single && <label className="avRow"><input type="checkbox" checked={!!options.askAdvisor}
            onChange={e => update({ askAdvisor: e.target.checked })}/>Always consult the advisor on this task</label>}
        </details>
        {(workers.length > 0 || options.advisor) && <p>{[...workers.map(label), ...(options.advisor ? ["Advisor · " + label(options.advisor)] : [])].join(" · ")}</p>}
      </section>
      <section>
        <div className="avRow"><Library aria-hidden/><strong className="grow">Skills and plugins</strong>
          <Button size="small" onClick={browse}>Browse library</Button></div>
        {skills.map(id => <Removable key={id} name={catalog?.items.find(item => item.id === id)?.name ?? (catalog ? "Unavailable" : "Loading…")}
          remove={() => update({ skills: skills.filter(value => value !== id) })}/>)}
      </section>
      <section>
        <label className="avRow"><input type="checkbox" checked={!!options.extended}
          onChange={e => update({ extended: e.target.checked })}/>Extended run</label>
        <p>Allow up to 120 tool rounds or 90 minutes per agent. The entire run stops after 110 minutes. Extra requests can increase costs.</p>
        <label className="avRow"><input type="checkbox" checked={!!options.reflect}
          onChange={e => update({ reflect: e.target.checked })}/>Reflect after the run</label>
        <p>Use one extra request to the lead model to suggest a reusable lesson. Review it in Learning before use.</p>
      </section>
      <section>
        <details className="avFold">
          <summary><Workflow aria-hidden/><strong>Lifecycle hooks</strong><small>{hooks.length || "Off"}</small></summary>
          <p>Run commands in the selected offline sandbox with the event as JSON on stdin. Use * for all events of the selected type.</p>
          {hooks.map((hook, i) => {
            const edit = (patch: Partial<AgentHook>) => update({ hooks: hooks.map((h, n) => n === i ? { ...h, ...patch } : h) });
            const tool = hook.event === "PreToolUse" || hook.event === "PostToolUse";
            return <div key={i} className="avHook">
              <div className="avRow">
                <select aria-label="Event" value={hook.event} onChange={e => edit({ event: e.target.value as AgentHook["event"], matcher: "*" })}>
                  {hookEvents.map(event => <option key={event}>{event}</option>)}
                </select>
                {tool && <input aria-label="Tool name" type="text" placeholder="Tool name or *" value={hook.matcher} onChange={e => edit({ matcher: e.target.value })}/>}
                {hook.event === "SessionStart" && <select aria-label="Session event" value={hook.matcher} onChange={e => edit({ matcher: e.target.value })}>
                  <option value="*">All starts</option><option value="startup">Startup</option><option value="resume">Resume</option><option value="compact">Compaction</option>
                </select>}
                <button type="button" className="icon" aria-label="Remove hook" onClick={() => update({ hooks: hooks.filter((_, n) => n !== i) })}><X/></button>
              </div>
              <textarea aria-label="Shell command" dir="ltr" rows={2} placeholder="Shell command" value={hook.command} maxLength={2000}
                onChange={e => edit({ command: e.target.value })}/>
            </div>;
          })}
          <Button size="small" icon={Plus} disabled={hooks.length >= 8} onClick={() => update({ hooks: [...hooks, { event: "PreToolUse", matcher: "*", command: "" }] })}>Add hook</Button>
        </details>
      </section>
    </div>
  </div>;
}

function Removable({ name, remove }: { name: string; remove(): void }) {
  return <div className="avRow"><span className="grow" dir="auto">{name}</span>
    <button type="button" className="icon" aria-label={"Remove " + name} onClick={remove}><X/></button>
  </div>;
}
