import { useEffect, useId, useState, useSyncExternalStore, type FormEvent } from "react";
import type { RoutedLearningMemory, RoutedLearningOperation, RoutedLearningWorkflow, RoutedMemoryKind, RoutedMemoryScope } from "../../../../../../source/shared/routed-learning";
import { SandButton } from "../../../ui/sand-kit-primitives";
import { SandSwitch } from "../../../ui/sand-form-primitives";
import { SandSelect } from "../../../ui/sand-floating-primitives";
import type { RoutedLearningController } from "./model";
import "./view.css";

type Mutate = (operation: RoutedLearningOperation) => Promise<boolean>;

function dateLabel(value: number | undefined): string | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString();
}

function Sources({ ids }: { ids?: readonly string[] }) {
  const sources = [...new Set(ids?.filter((id) => id.length > 0) ?? [])];
  if (sources.length === 0) return null;
  return <details className="sand-learning__sources">
    <summary>Sources ({sources.length})</summary>
    <ul>{sources.map((id) => <li key={id}><code>{id}</code></li>)}</ul>
  </details>;
}

function memorySelector(memory: RoutedLearningMemory) {
  return {
    memoryId: memory.id,
    scope: memory.scope,
    ...(memory.project == null ? {} : { project: memory.project }),
    agentId: memory.agentId,
    expectedContent: memory.content
  };
}

function scopeLabel(memory: RoutedLearningMemory): string {
  return memory.scope === "user" ? "Shared with your assistants" : memory.scope === "project" ? `Project: ${memory.project ?? "unknown"}` : "This assistant";
}

const memoryOrigins = { explicit: "Saved by you", synthesis: "Learned", legacy: "Existing memory" };
const workflowOrigins = { explicit: "Saved by you", learned: "Learned", installed: "Installed" };

export function RoutedLearningPanel({ controller }: { controller: RoutedLearningController }) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [memoryQuery, setMemoryQuery] = useState("");
  const [memoryScope, setMemoryScope] = useState<RoutedMemoryScope | "all">("all");
  const [addingMemory, setAddingMemory] = useState(false);
  const [addingWorkflow, setAddingWorkflow] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const memoryHeadingId = useId();
  const workflowHeadingId = useId();
  const learningLabelId = useId();
  const searchId = useId();
  const scopeId = useId();
  const archivedId = useId();
  useEffect(() => { controller.open(); return () => controller.close(); }, [controller]);
  const state = snapshot.state;
  const disabled = snapshot.pending != null || snapshot.needsRefresh || state == null;
  const memories = state?.memories
    .filter((memory) => (memoryScope === "all" || memory.scope === memoryScope) && memory.content.toLocaleLowerCase().includes(memoryQuery.toLocaleLowerCase()))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt) ?? [];
  const workflows = (state?.workflows ?? []).toSorted((a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name));
  return <section aria-busy={snapshot.pending != null} aria-label="Learning" className="sand-learning">
    <div className="sand-learning__heading">
      <p>Manage what this assistant remembers and the workflows it can reuse.</p>
      <SandButton disabled={snapshot.pending != null} onClick={() => void controller.refresh()} size="sm" variant="secondary">Refresh</SandButton>
    </div>
    {snapshot.error == null ? null : <div aria-live="polite" className="sand-learning__error" role="alert">{snapshot.error}</div>}
    {snapshot.pending === "loading" && state == null ? <p aria-live="polite" role="status">Loading learning…</p> : null}
    {state == null ? null : <>
      <div className="sand-learning__card sand-learning__setting">
        <div><strong id={learningLabelId}>Automatic learning</strong><p>Save useful preferences and improve workflows after completed conversations.</p></div>
        <SandSwitch checked={state.settings.automaticLearning} disabled={disabled} label={<span className="sand-learning__sr-only">Automatic learning</span>} onCheckedChange={(automaticLearning) => void controller.mutate({ action: "set_learning", automaticLearning })} size="sm" />
      </div>
      <section aria-labelledby={memoryHeadingId}>
        <div className="sand-learning__section-heading"><h3 id={memoryHeadingId}>Memory <span>({state.memories.length})</span></h3><SandButton aria-expanded={addingMemory} disabled={disabled} onClick={() => setAddingMemory((open) => !open)} size="sm" variant="secondary">Add</SandButton></div>
        {addingMemory ? <MemoryEditor disabled={disabled} mutate={controller.mutate} onCancel={() => setAddingMemory(false)} onSaved={() => setAddingMemory(false)} projects={state.projects} /> : null}
        {state.memories.length === 0 ? <p className="sand-learning__empty">No memories yet. Add one here or ask this assistant to remember something.</p> : <>
          <div className="sand-learning__filters">
            <label htmlFor={searchId}><span className="sand-learning__sr-only">Search memory</span><input id={searchId} onChange={(event) => setMemoryQuery(event.currentTarget.value)} placeholder="Search memory" type="search" value={memoryQuery} /></label>
            <label htmlFor={scopeId}><span className="sand-learning__sr-only">Filter memory scope</span><SandSelect<RoutedMemoryScope | "all"> ariaLabel="Filter memory scope" id={scopeId} onValueChange={setMemoryScope} value={memoryScope} options={[{ value: "all", label: "All scopes" }, { value: "agent", label: "This assistant" }, { value: "user", label: "Shared" }, { value: "project", label: "Projects" }]} /></label>
          </div>
          {memories.length === 0 ? <p className="sand-learning__empty">No memories match these filters.</p> : <ul className="sand-learning__list">{memories.map((memory) => <li key={`${memory.scope}:${memory.project ?? ""}:${memory.agentId}:${memory.id}`}><MemoryCard disabled={disabled} memory={memory} mutate={controller.mutate} projects={state.projects} /></li>)}</ul>}
        </>}
      </section>
      <section aria-labelledby={workflowHeadingId}>
        <div className="sand-learning__section-heading"><h3 id={workflowHeadingId}>Workflows <span>({state.workflows.length})</span></h3><SandButton aria-expanded={addingWorkflow} disabled={disabled} onClick={() => setAddingWorkflow((open) => !open)} size="sm" variant="secondary">Add</SandButton></div>
        {addingWorkflow ? <WorkflowEditor disabled={disabled} mutate={controller.mutate} onCancel={() => setAddingWorkflow(false)} onSaved={() => setAddingWorkflow(false)} /> : null}
        {workflows.length === 0 ? <p className="sand-learning__empty">No workflows yet. Save a method here or ask this assistant to learn a workflow.</p> : <ul className="sand-learning__list">{workflows.map((workflow) => <li key={workflow.id}><WorkflowCard disabled={disabled} mutate={controller.mutate} workflow={workflow} /></li>)}</ul>}
        {state.archivedWorkflows.length === 0 ? null : <>
          <label className="sand-learning__archived-toggle" htmlFor={archivedId}><input checked={showArchived} id={archivedId} onChange={(event) => setShowArchived(event.currentTarget.checked)} type="checkbox" />Show archived workflows ({state.archivedWorkflows.length})</label>
          {showArchived ? <ul aria-label="Archived workflows" className="sand-learning__list">{state.archivedWorkflows.map((workflow) => <li key={workflow.id}><WorkflowCard archived disabled={disabled} mutate={controller.mutate} workflow={workflow} /></li>)}</ul> : null}
        </>}
      </section>
    </>}
    {snapshot.pending === "saving" ? <p aria-live="polite" role="status">Saving and refreshing learning…</p> : null}
  </section>;
}

function MemoryCard({ memory, projects, disabled, mutate }: { memory: RoutedLearningMemory; projects: readonly string[]; disabled: boolean; mutate: Mutate }) {
  const [editing, setEditing] = useState(false);
  const created = dateLabel(memory.createdAt);
  return <article className="sand-learning__card">
    {editing ? <MemoryEditor disabled={disabled} memory={memory} mutate={mutate} onCancel={() => setEditing(false)} onSaved={() => setEditing(false)} projects={projects} /> : <>
      <p className="sand-learning__content">{memory.content}</p>
      <div className="sand-learning__metadata"><span>{scopeLabel(memory)}</span><span>{memory.kind === "profile" ? "Profile fact" : "Recent fact"}</span><span>{memoryOrigins[memory.origin]}</span>{created == null ? null : <time dateTime={new Date(memory.createdAt).toISOString()}>{created}</time>}{memory.pinned ? <span>Pinned</span> : null}</div>
      <Sources ids={memory.sourceEvidenceIds} />
      <div className="sand-learning__actions">
        <SandButton disabled={disabled} onClick={() => setEditing(true)} size="sm" variant="secondary">Edit</SandButton>
        <SandButton aria-pressed={memory.pinned} disabled={disabled} onClick={() => void mutate({ action: "pin_memory", ...memorySelector(memory), pinned: !memory.pinned })} size="sm" variant="secondary">{memory.pinned ? "Unpin" : "Pin"}</SandButton>
        <SandButton disabled={disabled} onClick={() => void mutate({ action: "forget", ...memorySelector(memory) })} sentiment="danger" size="sm" variant="secondary">Forget</SandButton>
      </div>
    </>}
  </article>;
}

function MemoryEditor({ memory, projects, disabled, mutate, onCancel, onSaved }: { memory?: RoutedLearningMemory; projects: readonly string[]; disabled: boolean; mutate: Mutate; onCancel(): void; onSaved(): void }) {
  const [originalMemory] = useState(memory);
  const [content, setContent] = useState(memory?.content ?? "");
  const [kind, setKind] = useState<RoutedMemoryKind>(memory?.kind ?? "profile");
  const [scope, setScope] = useState<RoutedMemoryScope>(memory?.scope ?? "agent");
  const [project, setProject] = useState(memory?.project ?? projects[0] ?? "");
  const contentId = useId();
  const kindId = useId();
  const scopeId = useId();
  const projectId = useId();
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (disabled || content.trim().length === 0 || scope === "project" && project.length === 0) return;
    const operation: RoutedLearningOperation = originalMemory == null
      ? { action: "remember", content: content.trim(), kind, scope, ...(scope === "project" ? { project } : {}) }
      : { action: "correct_memory", ...memorySelector(originalMemory), content: content.trim(), kind };
    if (await mutate(operation)) onSaved();
  };
  return <form aria-label={memory == null ? "Add memory" : "Edit memory"} className="sand-learning__editor" onSubmit={(event) => void save(event)}>
    <label htmlFor={contentId}>Memory<textarea disabled={disabled} id={contentId} maxLength={2_000} onChange={(event) => setContent(event.currentTarget.value)} required rows={3} value={content} /></label>
    <label htmlFor={kindId}>Type<SandSelect<RoutedMemoryKind> ariaLabel="Memory type" disabled={disabled} id={kindId} onValueChange={setKind} value={kind} options={[{ value: "profile", label: "Profile fact" }, { value: "log", label: "Recent fact" }]} /></label>
    {memory == null ? <>
      <label htmlFor={scopeId}>Available to<SandSelect<RoutedMemoryScope> ariaLabel="Available to" disabled={disabled} id={scopeId} onValueChange={setScope} value={scope} options={[{ value: "agent", label: "This assistant" }, { value: "user", label: "Your assistants" }, { value: "project", label: "A project", disabled: projects.length === 0 }]} /></label>
      {scope === "project" ? <label htmlFor={projectId}>Project<SandSelect ariaLabel="Project" disabled={disabled} id={projectId} onValueChange={setProject} required value={project} options={projects.map((item) => ({ value: item, label: item }))} /></label> : null}
    </> : <small>{scopeLabel(memory)}</small>}
    <div className="sand-learning__actions"><SandButton disabled={disabled || content.trim().length === 0 || scope === "project" && project.length === 0} size="sm" type="submit">Save</SandButton><SandButton disabled={disabled} onClick={onCancel} size="sm" variant="secondary">Cancel</SandButton></div>
  </form>;
}

function WorkflowCard({ workflow, archived = false, disabled, mutate }: { workflow: RoutedLearningWorkflow; archived?: boolean; disabled: boolean; mutate: Mutate }) {
  const [editing, setEditing] = useState(false);
  const canEdit = workflow.source === "workflow" && !archived;
  const created = dateLabel(workflow.createdAt);
  return <article className="sand-learning__card" data-archived={archived || undefined}>
    {editing ? <WorkflowEditor disabled={disabled} mutate={mutate} onCancel={() => setEditing(false)} onSaved={() => setEditing(false)} workflow={workflow} /> : <>
      <h4>{workflow.name}</h4>
      {workflow.description.length === 0 ? null : <p className="sand-learning__content">{workflow.description}</p>}
      <div className="sand-learning__metadata"><span>{workflowOrigins[workflow.origin]}</span><span>Revision {workflow.revision}</span><span>Loaded {workflow.useCount} {workflow.useCount === 1 ? "time" : "times"}</span>{created == null ? null : <time dateTime={new Date(workflow.createdAt as number).toISOString()}>{created}</time>}{workflow.pinned ? <span>Pinned</span> : null}{archived ? <span>Archived</span> : null}{!archived && !workflow.isEnabledForAgent ? <span>Inactive</span> : null}</div>
      <details className="sand-learning__steps"><summary>Workflow steps</summary><pre>{workflow.body}</pre></details>
      <Sources ids={workflow.sourceEvidenceIds} />
      <div className="sand-learning__actions">
        {canEdit ? <SandButton disabled={disabled} onClick={() => setEditing(true)} size="sm" variant="secondary">Edit</SandButton> : null}
        {archived ? <SandButton disabled={disabled} onClick={() => void mutate({ action: "restore_workflow", workflowId: workflow.id, expectedBody: workflow.body })} size="sm" variant="secondary">Restore</SandButton> : <>
          {canEdit ? <>
            <SandButton aria-pressed={workflow.pinned} disabled={disabled} onClick={() => void mutate({ action: "pin_workflow", workflowId: workflow.id, expectedBody: workflow.body, pinned: !workflow.pinned })} size="sm" variant="secondary">{workflow.pinned ? "Unpin" : "Pin"}</SandButton>
            <SandButton disabled={disabled} onClick={() => void mutate({ action: "archive_workflow", workflowId: workflow.id, expectedBody: workflow.body })} size="sm" variant="secondary">Archive</SandButton>
          </> : null}
        </>}
      </div>
    </>}
  </article>;
}

function WorkflowEditor({ workflow, disabled, mutate, onCancel, onSaved }: { workflow?: RoutedLearningWorkflow; disabled: boolean; mutate: Mutate; onCancel(): void; onSaved(): void }) {
  const [originalWorkflow] = useState(workflow);
  const [name, setName] = useState(workflow?.name ?? "");
  const [description, setDescription] = useState(workflow?.description ?? "");
  const [body, setBody] = useState(workflow?.body ?? "");
  const nameId = useId();
  const descriptionId = useId();
  const bodyId = useId();
  const changedWhileEditing = workflow != null && originalWorkflow != null && (workflow.body !== originalWorkflow.body || workflow.name !== originalWorkflow.name || workflow.description !== originalWorkflow.description);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (disabled || changedWhileEditing || name.trim().length === 0 || body.trim().length === 0 || body.length > 16_000) return;
    const operation: RoutedLearningOperation = { action: "save_workflow", name: name.trim(), description: description.trim(), body: body.trim(), ...(originalWorkflow == null ? {} : { workflowId: originalWorkflow.id, expectedBody: originalWorkflow.body }) };
    if (await mutate(operation)) onSaved();
  };
  return <form aria-label={workflow == null ? "Add workflow" : "Edit workflow"} className="sand-learning__editor" onSubmit={(event) => void save(event)}>
    <label htmlFor={nameId}>Name<input disabled={disabled} id={nameId} maxLength={80} onChange={(event) => setName(event.currentTarget.value)} required value={name} /></label>
    <label htmlFor={descriptionId}>Description<textarea disabled={disabled} id={descriptionId} maxLength={1_536} onChange={(event) => setDescription(event.currentTarget.value)} rows={2} value={description} /></label>
    <label htmlFor={bodyId}>Workflow steps<textarea className="sand-learning__workflow-body" disabled={disabled} id={bodyId} maxLength={16_000} onChange={(event) => setBody(event.currentTarget.value)} placeholder="Describe the steps, tools, and known pitfalls." required rows={8} spellCheck={false} value={body} /></label>
    {body.length > 16_000 ? <p role="status">Keep workflow steps under 16,000 characters before saving.</p> : null}
    {changedWhileEditing ? <p role="status">This workflow changed while you were editing. Cancel and reopen the edit to use the latest version.</p> : null}
    <div className="sand-learning__actions"><SandButton disabled={disabled || changedWhileEditing || name.trim().length === 0 || body.trim().length === 0 || body.length > 16_000} size="sm" type="submit">Save</SandButton><SandButton disabled={disabled} onClick={onCancel} size="sm" variant="secondary">Cancel</SandButton></div>
  </form>;
}
