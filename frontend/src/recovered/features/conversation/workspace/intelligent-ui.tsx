import { ThemeTab, ThemeTabs } from "../../../ui/theme-tabs";
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { compileIntelligentUi, evaluateIntelligentUiExpression, getIntelligentUiChildren, intelligentUiSubmissionSchema,
  type IntelligentUiComponent, type IntelligentUiSubmission } from "../../../../../../source/shared/intelligent-ui";
import { SandCheckbox, SandTextField } from "../../../ui/sand-form-primitives";
import { SandButton, SandIcon } from "../../../ui/sand-kit-primitives";
import { intelligentUiDraftSchemaSignature, useIntelligentUiDraft, type IntelligentUiStateScope, type IntelligentUiDraftFields } from "./intelligent-ui-state";
import "./intelligent-ui.css";

export type { IntelligentUiSubmission } from "../../../../../../source/shared/intelligent-ui";
type ChecklistSpec = Extract<IntelligentUiComponent, { type: "checklist" }>;
type CalculatorSpec = Extract<IntelligentUiComponent, { type: "calculator" }>;
type ComponentSegment = Extract<ReturnType<typeof compileIntelligentUi>[number], { kind: "component" }>;
type NumericValues = Readonly<Record<string, number>>;
interface UiContextValue {
  scope?: IntelligentUiStateScope;
  onSubmit?: (snapshot: IntelligentUiSubmission) => Promise<void>;
  submitDisabled: boolean;
  calculators: Readonly<Record<string, NumericValues | null>>;
  publishCalculator(id: string, values: NumericValues | null): void;
}
const UiContext = createContext<UiContextValue>({ submitDisabled: false, calculators: {}, publishCalculator() {} });

function useComponentDraft(componentId: string, fields: IntelligentUiDraftFields) {
  const { scope } = useContext(UiContext);
  return useIntelligentUiDraft(scope == null ? undefined : { ...scope, componentId, schemaSignature: intelligentUiDraftSchemaSignature(fields) }, fields);
}

function SubmitControl({ snapshot, label, valid = true }: { snapshot: IntelligentUiSubmission; label: string; valid?: boolean }) {
  const { onSubmit, submitDisabled } = useContext(UiContext);
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null), [sent, setSent] = useState(false);
  const inFlight = useRef(false), fingerprint = JSON.stringify(snapshot);
  useEffect(() => { setSent(false); setError(null); }, [fingerprint]);
  if (!onSubmit) return null;
  const submit = async () => {
    if (inFlight.current || submitDisabled || !valid) return;
    const parsed = intelligentUiSubmissionSchema.safeParse(snapshot);
    if (!parsed.success) { setError("Check the selected values before continuing."); return; }
    inFlight.current = true; setPending(true); setError(null); setSent(false);
    try { await onSubmit(parsed.data); setSent(true); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "The values could not be sent. Try again when the chat reconnects."); }
    finally { inFlight.current = false; setPending(false); }
  };
  return <div className="sand-intelligent-ui__feedback" aria-busy={pending || undefined}>
    <SandButton className="sand-intelligent-ui__action" size="md" shape="pill" variant="secondary"
      disabled={!valid || submitDisabled || pending} onClick={() => void submit()}>{label}</SandButton>
    {pending ? <span className="sand-intelligent-ui__detail" role="status">Sending…</span> : sent ? <span className="sand-intelligent-ui__detail" role="status">Sent to agent</span> : null}
    {error ? <span className="sand-intelligent-ui__detail" role="alert">{error}</span> : null}
  </div>;
}

function Checklist({ component }: { component: ChecklistSpec }) {
  const fields: IntelligentUiDraftFields = Object.fromEntries(component.items.map(item => [item.id, { type: "boolean" as const }]));
  const draft = useComponentDraft(component.id, fields);
  const checked: Record<string, boolean> = Object.fromEntries(component.items.map(item => [item.id, typeof draft.values[item.id] === "boolean" ? draft.values[item.id] : item.checked ?? false]));
  const count = Object.values(checked).filter(Boolean).length;
  return <><span className="sand-intelligent-ui__detail" aria-live="polite">{count} of {component.items.length} complete</span>
    <ul className="sand-intelligent-ui__checklist">{component.items.map(item => <li key={item.id} data-checked={checked[item.id]}>
      <SandCheckbox checked={checked[item.id]} onCheckedChange={value => draft.setValue(item.id, value)}
        label={<>{item.label}{item.detail ? <small>{item.detail}</small> : null}</>} />
    </li>)}</ul>
    <SubmitControl label={component.submitLabel ?? "Continue with this plan"}
      snapshot={{ componentId: component.id, title: component.title, type: "checklist", values: checked }} />
  </>;
}

function Calculator({ component }: { component: CalculatorSpec }) {
  const fields: IntelligentUiDraftFields = Object.fromEntries(component.inputs.map(input => [input.id, { type: "number" as const, min: input.min, max: input.max }]));
  const draft = useComponentDraft(component.id, fields), fieldId = useId();
  const { publishCalculator } = useContext(UiContext);
  const values: Record<string, number> = {}, errors: Record<string, string | undefined> = {};
  for (const input of component.inputs) {
    const raw = typeof draft.values[input.id] === "string" ? draft.values[input.id] as string : String(input.value);
    const value = raw.trim() === "" ? NaN : Number(raw);
    values[input.id] = value;
    errors[input.id] = !Number.isFinite(value) ? "Enter a number." : value < input.min || value > input.max ? `Enter a value from ${input.min} to ${input.max}.` : undefined;
  }
  const valid = Object.values(errors).every(error => error == null), valueSignature = JSON.stringify(valid ? values : null);
  useEffect(() => { publishCalculator(component.id, valid ? values : null); }, [component.id, valueSignature, publishCalculator]);
  const outputs = component.outputs.map(output => ({ output, value: valid ? evaluateIntelligentUiExpression(output.expression, values) : null }));
  const calculated = valid && outputs.every(output => output.value !== null);
  return <><div className="sand-intelligent-ui__inputs">{component.inputs.map(input => {
    const id = `${fieldId}-${input.id}`, raw = typeof draft.values[input.id] === "string" ? draft.values[input.id] as string : String(input.value);
    return <div className="sand-intelligent-ui__input" key={input.id}>
      <SandTextField id={id} label={input.label} type="number" min={input.min} max={input.max} step={input.step ?? "any"}
        error={errors[input.id]} value={raw} onChange={event => draft.setValue(input.id, event.target.value)} />
      {input.control === "slider" ? <input className="sand-intelligent-ui__slider" type="range" aria-label={`${input.label} slider`}
        min={input.min} max={input.max} step={input.step ?? 1} value={errors[input.id] ? input.value : values[input.id]}
        onChange={event => draft.setValue(input.id, event.target.value)} /> : null}
    </div>;
  })}</div>
    <div className="sand-intelligent-ui__results"><dl className="sand-intelligent-ui__metrics" aria-live="polite">{outputs.map(({ output, value }, index) =>
      <div key={index}><dt>{output.label}</dt><dd><output>{value == null ? "—" : `${output.prefix ?? ""}${new Intl.NumberFormat(undefined, { minimumFractionDigits: output.precision ?? 2, maximumFractionDigits: output.precision ?? 2 }).format(value)}${output.suffix ?? ""}`}</output></dd></div>)}</dl>
      <SandButton className="sand-intelligent-ui__reset" size="sm" shape="pill" variant="secondary" disabled={Object.keys(draft.values).length === 0} onClick={() => draft.reset()}>Reset</SandButton>
    </div>
    {valid && !calculated ? <p className="sand-intelligent-ui__detail" role="status">This calculation is unavailable for these values.</p> : null}
    <SubmitControl label={component.submitLabel ?? "Use these values"} valid={calculated}
      snapshot={{ componentId: component.id, title: component.title, type: "calculator", values }} />
  </>;
}

function Chart({ component }: { component: Extract<IntelligentUiComponent, { type: "chart" }> }) {
  const { calculators } = useContext(UiContext);
  const bindings = component.calculatorId ? calculators[component.calculatorId] : undefined;
  const data = component.data.map(item => ({ ...item, value: item.expression && component.calculatorId
    ? bindings ? evaluateIntelligentUiExpression(item.expression, bindings) : bindings === null ? null : item.value : item.value }));
  const numbers = data.flatMap(item => item.value == null ? [] : [item.value]);
  const min = Math.min(0, ...numbers), max = Math.max(0, ...numbers), span = max - min || 1, zero = -min / span * 100;
  return <div className="sand-intelligent-ui__chart" role="img" aria-label={`${component.title}: ${data.map(item => `${item.label}, ${item.value == null ? "unavailable" : new Intl.NumberFormat().format(item.value)}${component.unit ? ` ${component.unit}` : ""}`).join("; ")}`}>
    {data.map((item, index) => <div className="sand-intelligent-ui__chart-row" key={index} aria-hidden="true">
      <span>{item.label}</span><div className="sand-intelligent-ui__chart-track"><span className="sand-intelligent-ui__chart-zero" style={{ left: `${zero}%` }} />
        {item.value == null ? null : <span className="sand-intelligent-ui__chart-bar" data-negative={item.value < 0 || undefined} style={{ left: `${item.value < 0 ? (item.value - min) / span * 100 : zero}%`, width: `${Math.abs(item.value) / span * 100}%` }} />}</div>
      <span className="sand-intelligent-ui__chart-value">{item.value == null ? "—" : `${new Intl.NumberFormat().format(item.value)}${component.unit ? ` ${component.unit}` : ""}`}</span>
    </div>)}
  </div>;
}

function Tabs({ component, childrenFor }: { component: Extract<IntelligentUiComponent, { type: "tabs" }>; childrenFor(ids: readonly string[]): ReactNode }) {
  const draft = useComponentDraft(component.id, { selected: { type: "choice", options: component.items.map(item => item.id) } });
  const selected = typeof draft.values.selected === "string" ? draft.values.selected : component.selectedId ?? component.items[0]!.id;
  const id = useId(), buttons = useRef(new Map<string, HTMLButtonElement>());
  const select = (next: string, focus = false) => { draft.setValue("selected", next); if (focus) buttons.current.get(next)?.focus(); };
  return <><ThemeTabs className="sand-intelligent-ui__tabs" role="tablist" aria-label={component.title}>
    {component.items.map((item, index) => <ThemeTab className="sand-intelligent-ui__tab" key={item.id}
      ref={node => { if (node) buttons.current.set(item.id, node); else buttons.current.delete(item.id); }}
      role="tab" id={`${id}-tab-${item.id}`} aria-controls={`${id}-panel-${item.id}`} aria-selected={selected === item.id} tabIndex={selected === item.id ? 0 : -1}
      onClick={() => select(item.id)} onKeyDown={event => {
        const next = event.key === "ArrowRight" ? (index + 1) % component.items.length : event.key === "ArrowLeft" ? (index + component.items.length - 1) % component.items.length : event.key === "Home" ? 0 : event.key === "End" ? component.items.length - 1 : -1;
        if (next >= 0) { event.preventDefault(); select(component.items[next]!.id, true); }
      }}>{item.label}</ThemeTab>)}
  </ThemeTabs>{component.items.map(item => <div className="sand-intelligent-ui__panel" role="tabpanel" id={`${id}-panel-${item.id}`} aria-labelledby={`${id}-tab-${item.id}`} hidden={selected !== item.id} key={item.id}>{childrenFor(item.children)}</div>)}</>;
}

function Disclosure({ component, childrenFor }: { component: Extract<IntelligentUiComponent, { type: "disclosure" }>; childrenFor(ids: readonly string[]): ReactNode }) {
  const draft = useComponentDraft(component.id, { open: { type: "boolean" } }), id = useId();
  const open = typeof draft.values.open === "boolean" ? draft.values.open : component.open ?? false;
  return <><SandButton className="sand-intelligent-ui__disclosure" size="md" variant="secondary" aria-expanded={open} aria-controls={id}
    onClick={() => draft.setValue("open", !open)}><SandIcon name={open ? "chevron-down" : "chevron-right"} size={12} />{component.title}</SandButton>
    <div className="sand-intelligent-ui__panel" id={id} hidden={!open}>{childrenFor(component.children)}</div></>;
}

function ComponentView({ segment, childrenFor }: { segment: ComponentSegment; childrenFor(ids: readonly string[]): ReactNode }) {
  const { component } = segment, titleId = useId();
  return <section className="sand-intelligent-ui" data-ui-type={component.type} data-ui-id={component.id} data-ui-revision={segment.revision} aria-labelledby={titleId}>
    {component.type === "disclosure" ? <h3 id={titleId} className="sand-intelligent-ui__sr-only">{component.title}</h3> : <h3 id={titleId}>{component.title}</h3>}
    {component.dataLabel ? <span className="sand-intelligent-ui__data-label">{component.dataLabel}</span> : null}
    {component.description ? <p className="sand-intelligent-ui__detail">{component.description}</p> : null}
    {component.type === "card" ? <><p>{component.body}</p>{component.items ? <ul>{component.items.map((item, index) => <li key={index}>{item}</li>)}</ul> : null}</> : null}
    {component.type === "metrics" ? <dl className="sand-intelligent-ui__metrics">{component.items.map((item, index) => <div key={index}><dt>{item.label}</dt><dd>{item.value}</dd>{item.detail ? <small>{item.detail}</small> : null}</div>)}</dl> : null}
    {component.type === "table" ? <div className="sand-intelligent-ui__table" role="region" aria-label={component.title} tabIndex={0}><table><thead><tr>{component.columns.map((column, index) => <th key={index} scope="col">{column}</th>)}</tr></thead><tbody>{component.rows.map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table></div> : null}
    {component.type === "chart" ? <Chart component={component} /> : null}
    {component.type === "timeline" ? <ol className="sand-intelligent-ui__timeline">{component.items.map((item, index) => <li key={index}><span className="sand-intelligent-ui__time">{item.time}</span><div>{item.label}{item.detail ? <small>{item.detail}</small> : null}</div></li>)}</ol> : null}
    {component.type === "checklist" ? <Checklist component={component} /> : null}
    {component.type === "calculator" ? <Calculator component={component} /> : null}
    {component.type === "group" ? <div className="sand-intelligent-ui__group">{childrenFor(component.children)}</div> : null}
    {component.type === "grid" ? <div className="sand-intelligent-ui__grid" data-columns={component.columns}>{childrenFor(component.children)}</div> : null}
    {component.type === "tabs" ? <Tabs component={component} childrenFor={childrenFor} /> : null}
    {component.type === "disclosure" ? <Disclosure component={component} childrenFor={childrenFor} /> : null}
  </section>;
}

function PendingVisual() {
  return <div className="sand-intelligent-ui__pending" role="status"><span className="sand-intelligent-ui__skeleton" aria-hidden="true" /><span>Preparing the next part…</span></div>;
}

/** The component's identity survives revisions, layout changes and returning to a chat. */
export function IntelligentUiBlock({ source, streaming = false, stateScope, onSubmit, submitDisabled = false }: {
  source: string; streaming?: boolean; stateScope?: IntelligentUiStateScope;
  onSubmit?: (snapshot: IntelligentUiSubmission) => Promise<void>; submitDisabled?: boolean;
}) {
  const segments = useMemo(() => compileIntelligentUi(source, streaming), [source, streaming]);
  const [calculators, setCalculators] = useState<Record<string, NumericValues | null>>({});
  const publishCalculator = useMemo(() => (id: string, values: NumericValues | null) => setCalculators(current =>
    JSON.stringify(current[id]) === JSON.stringify(values) ? current : { ...current, [id]: values }), []);
  const byId = new Map(segments.flatMap(segment => segment.kind === "component" ? [[segment.component.id, segment] as const] : []));
  const owned = new Set([...byId.values()].flatMap(segment => getIntelligentUiChildren(segment.component)));
  const render = (id: string, ancestors: ReadonlySet<string> = new Set()): ReactNode => {
    const segment = byId.get(id);
    if (!segment) return streaming ? <PendingVisual key={`pending-${id}`} /> : <div key={`missing-${id}`} className="sand-intelligent-ui__detail" role="status">This part of the answer is unavailable.</div>;
    if (ancestors.has(id)) return null;
    const next = new Set([...ancestors, id]);
    return <ComponentView segment={segment} key={segment.key} childrenFor={ids => ids.map(child => render(child, next))} />;
  };
  return <UiContext.Provider value={{ scope: stateScope, onSubmit, submitDisabled, calculators, publishCalculator }}>
    <div className="sand-intelligent-ui-stream" data-intelligent-ui="true">{segments.map(segment => segment.kind === "component"
      ? owned.has(segment.component.id) ? null : render(segment.component.id)
      : segment.kind === "source" ? <div className="sand-intelligent-ui__error" role="status" key={segment.key}>{segment.message ?? "Part of this visual could not be displayed. Ask the agent to explain it in text."}</div>
        : segment.targetId && owned.has(segment.targetId) ? null : <PendingVisual key={segment.key} />)}</div>
  </UiContext.Provider>;
}
