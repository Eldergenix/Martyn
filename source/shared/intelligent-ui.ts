import { z } from "zod";

export const INTELLIGENT_UI_LANGUAGE = "praxa-ui";
export const INTELLIGENT_UI_MAX_COMPONENTS = 24;
export const INTELLIGENT_UI_MAX_SOURCE = 131_072;
export const INTELLIGENT_UI_PROTOCOL_VERSION = 1;
export const INTELLIGENT_UI_MAX_RECORDS = 256;
const label = z.string().trim().min(1).max(240);
const detail = z.string().max(2_000);
const identifier = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/);
const base = { id: identifier, title: label, description: detail.optional(),
  dataLabel: z.enum(["Example data", "User inputs"]).optional() };
const number = z.number().finite().min(-1e15).max(1e15);
const inputSchema = z.object({ id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/), label, value: number, min: number, max: number,
  step: z.number().finite().positive().max(1e15).optional(), control: z.enum(["number", "slider"]).optional() }).strict();
const outputSchema = z.object({ label, expression: z.string().min(1).max(240),
  prefix: z.string().max(20).optional(), suffix: z.string().max(40).optional(),
  precision: z.number().int().min(0).max(6).optional() }).strict();

/** Model output selects data and layouts, never HTML, JavaScript or host actions. */
export const intelligentUiComponentSchema = z.discriminatedUnion("type", [
  z.object({ ...base, type: z.literal("card"), body: detail,
    items: z.array(label).max(20).optional() }).strict(),
  z.object({ ...base, type: z.literal("metrics"), items: z.array(z.object({ label,
    value: z.string().min(1).max(120), detail: detail.optional() }).strict()).min(1).max(12) }).strict(),
  z.object({ ...base, type: z.literal("table"), columns: z.array(label).min(1).max(8),
    rows: z.array(z.array(z.string().max(500)).min(1).max(8)).max(50) }).strict(),
  z.object({ ...base, type: z.literal("chart"), unit: z.string().max(40).optional(),
    calculatorId: identifier.optional(),
    data: z.array(z.object({ label, value: number, expression: z.string().min(1).max(240).optional() }).strict()).min(1).max(30) }).strict(),
  z.object({ ...base, type: z.literal("checklist"), items: z.array(z.object({ id: identifier,
    label, detail: detail.optional(), checked: z.boolean().optional() }).strict()).min(1).max(30), submitLabel: label.optional() }).strict(),
  z.object({ ...base, type: z.literal("timeline"), items: z.array(z.object({ label,
    time: z.string().min(1).max(80), detail: detail.optional() }).strict()).min(1).max(30) }).strict(),
  z.object({ ...base, type: z.literal("calculator"), inputs: z.array(inputSchema).min(1).max(6),
    outputs: z.array(outputSchema).min(1).max(8), submitLabel: label.optional() }).strict(),
  z.object({ ...base, type: z.literal("group"), children: z.array(identifier).min(1).max(24) }).strict(),
  z.object({ ...base, type: z.literal("grid"), children: z.array(identifier).min(1).max(24), columns: z.union([z.literal(2), z.literal(3)]) }).strict(),
  z.object({ ...base, type: z.literal("disclosure"), children: z.array(identifier).min(1).max(24), open: z.boolean().optional() }).strict(),
  z.object({ ...base, type: z.literal("tabs"), items: z.array(z.object({ id: identifier, label,
    children: z.array(identifier).min(1).max(24) }).strict()).min(1).max(8), selectedId: identifier.optional() }).strict(),
]).superRefine((component, ctx) => {
  const invalid = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
  if (component.type === "table" && component.rows.some(row => row.length !== component.columns.length)) invalid("Rows must match columns.");
  if (component.type === "checklist" && new Set(component.items.map(item => item.id)).size !== component.items.length) invalid("Item ids must be unique.");
  if (component.type === "chart" && component.data.some(item => item.expression) && !component.calculatorId) invalid("Bound chart expressions need a calculatorId.");
  if (component.type === "tabs") {
    if (new Set(component.items.map(item => item.id)).size !== component.items.length) invalid("Tab ids must be unique.");
    if (component.selectedId && !component.items.some(item => item.id === component.selectedId)) invalid("The selected tab must exist.");
  }
  const children = component.type === "tabs" ? component.items.flatMap(item => item.children)
    : "children" in component ? component.children : [];
  if (children.length > INTELLIGENT_UI_MAX_COMPONENTS || new Set(children).size !== children.length) invalid("Child ids must be unique and bounded.");
  if (component.type === "calculator") {
    if (new Set(component.inputs.map(input => input.id)).size !== component.inputs.length) invalid("Input ids must be unique.");
    if (component.inputs.some(input => input.min >= input.max || input.value < input.min || input.value > input.max)) invalid("Input bounds must contain the default value.");
    const values = Object.fromEntries(component.inputs.map(input => [input.id, input.value]));
    if (component.outputs.some(output => !isIntelligentUiExpression(output.expression, values))) invalid("Use arithmetic expressions with declared input ids only.");
  }
});
export type IntelligentUiComponent = z.infer<typeof intelligentUiComponentSchema>;
const revision = z.number().int().positive().max(1_000_000_000);
export const intelligentUiRecordSchema = z.discriminatedUnion("event", [
  z.object({ version: z.literal(INTELLIGENT_UI_PROTOCOL_VERSION), event: z.literal("create"), revision, component: intelligentUiComponentSchema }).strict(),
  z.object({ version: z.literal(INTELLIGENT_UI_PROTOCOL_VERSION), event: z.literal("update"), revision, component: intelligentUiComponentSchema }).strict(),
  z.object({ version: z.literal(INTELLIGENT_UI_PROTOCOL_VERSION), event: z.literal("complete"), revision, id: identifier }).strict(),
]);
export type IntelligentUiRecord = z.infer<typeof intelligentUiRecordSchema>;
export type IntelligentUiSegment = { kind: "component"; component: IntelligentUiComponent; key: string; revision: number; status: "streaming" | "complete" }
  | { kind: "source"; source: string; key: string; message?: string } | { kind: "pending"; key: string; targetId?: string };

/** A feedback button sends scalar user selections, never executable actions. */
export const intelligentUiSubmissionSchema = z.object({ componentId: identifier, title: label,
  type: z.enum(["calculator", "checklist"]),
  values: z.record(identifier, z.union([z.string().max(500), number, z.boolean()]))
    .refine(values => Object.keys(values).length > 0 && Object.keys(values).length <= 30, "Feedback values must be bounded.") }).strict();
export type IntelligentUiSubmission = z.infer<typeof intelligentUiSubmissionSchema>;

export function getIntelligentUiChildren(component: IntelligentUiComponent): string[] {
  return component.type === "tabs" ? component.items.flatMap(item => item.children)
    : "children" in component ? [...component.children] : [];
}

function graphError(components: ReadonlyMap<string, IntelligentUiComponent>): string | null {
  const owners = new Map<string, string>();
  for (const component of components.values()) {
    for (const childId of getIntelligentUiChildren(component)) {
      const owner = owners.get(childId);
      if (owner && owner !== component.id) return "A visual can belong to only one layout.";
      owners.set(childId, component.id);
    }
    if (component.type === "chart" && component.calculatorId) {
      const calculator = components.get(component.calculatorId);
      if (calculator && calculator.type !== "calculator") return "The chart must reference a calculator.";
      if (calculator?.type === "calculator") {
        const values = Object.fromEntries(calculator.inputs.map(input => [input.id, input.value]));
        if (component.data.some(item => item.expression && !isIntelligentUiExpression(item.expression, values))) return "The chart expression uses an unavailable input.";
      }
    }
  }
  const visit = (id: string, ancestors: ReadonlySet<string>): string | null => {
    if (ancestors.has(id)) return "A visual layout cannot contain a cycle.";
    if (ancestors.size >= 8) return "The visual layout is nested too deeply.";
    const component = components.get(id);
    if (!component) return null;
    const next = new Set(ancestors); next.add(id);
    for (const child of getIntelligentUiChildren(component)) {
      const error = visit(child, next); if (error) return error;
    }
    return null;
  };
  for (const id of components.keys()) { const error = visit(id, new Set()); if (error) return error; }
  return null;
}

/** Each complete NDJSON record can render before the enclosing fence closes. */
export function compileIntelligentUi(source: string, streaming = false): IntelligentUiSegment[] {
  if (source.length > INTELLIGENT_UI_MAX_SOURCE) {
    const bounded = source.slice(0, INTELLIGENT_UI_MAX_SOURCE), boundary = Math.max(bounded.lastIndexOf("\n"), bounded.lastIndexOf("\r"));
    const validPrefix = boundary > 0 ? compileIntelligentUi(bounded.slice(0, boundary), streaming) : [];
    return [...validPrefix, { kind: "source", source: boundary > 0 ? source.slice(boundary + 1) : source, key: "limit", message: "This visual exceeded its size limit." }];
  }
  const lines = source.split(/\r\n|\n|\r/u), segments: IntelligentUiSegment[] = [];
  const components = new Map<string, IntelligentUiComponent>();
  const entries = new Map<string, { index: number; revision: number; status: "streaming" | "complete"; source: string }>();
  const reject = (line: string, key: string, message: string) => segments.push({ kind: "source", source: line, key, message });
  let count = 0;
  for (const [index, line] of lines.entries()) {
    if (line.trim().length === 0) continue;
    const key = `line-${index}`;
    if (++count > INTELLIGENT_UI_MAX_RECORDS || line.length > 16_384) {
      reject(lines.slice(index).join("\n"), key, "This visual exceeded its record limit.");
      break;
    }
    try {
      const json: unknown = JSON.parse(line);
      const versioned = typeof json === "object" && json !== null && "version" in json;
      const parsed = versioned ? intelligentUiRecordSchema.safeParse(json) : intelligentUiComponentSchema.safeParse(json);
      if (!parsed.success) { reject(line, key, "This visual update contains unsupported or invalid values."); continue; }
      const record = versioned ? parsed.data as IntelligentUiRecord : null;
      if (record?.event === "complete") {
        const previous = entries.get(record.id);
        if (!previous || previous.status === "complete" || record.revision <= previous.revision) {
          reject(line, key, "This visual completion does not match an active revision."); continue;
        }
        const component = components.get(record.id)!;
        entries.set(record.id, { ...previous, revision: record.revision, status: "complete" });
        segments[previous.index] = { kind: "component", component, key: `component:${record.id}`, revision: record.revision, status: "complete" };
        continue;
      }
      const component = record ? record.component : parsed.data as IntelligentUiComponent;
      const previous = entries.get(component.id);
      const nextRevision = record?.revision ?? 0;
      if (record?.event === "update") {
        if (!previous || previous.status === "complete" || nextRevision <= previous.revision || components.get(component.id)?.type !== component.type) {
          reject(line, key, "This visual update does not match an active newer revision."); continue;
        }
      } else if (previous) { reject(line, key, "This visual id already exists."); continue; }
      if (!previous && components.size >= INTELLIGENT_UI_MAX_COMPONENTS) { reject(line, key, "This answer contains too many visuals."); continue; }
      const candidate = new Map(components); candidate.set(component.id, component);
      const error = graphError(candidate);
      if (error) { reject(line, key, error); continue; }
      const componentIndex = previous?.index ?? segments.length;
      const status = record ? "streaming" : "complete";
      components.set(component.id, component);
      entries.set(component.id, { index: componentIndex, revision: nextRevision, status, source: line });
      const segment: IntelligentUiSegment = { kind: "component", component, key: `component:${component.id}`, revision: nextRevision, status };
      if (previous) segments[componentIndex] = segment; else segments.push(segment);
    } catch {
      segments.push(streaming && index === lines.length - 1
        ? { kind: "pending", key } : { kind: "source", source: line, key, message: "This visual update could not be read." });
    }
  }
  const missing = new Map<string, string[]>();
  for (const component of components.values()) {
    const references = getIntelligentUiChildren(component);
    if (component.type === "chart" && component.calculatorId) references.push(component.calculatorId);
    const unresolved = references.filter(id => !components.has(id));
    if (unresolved.length) missing.set(component.id, unresolved);
  }
  if (streaming) {
    for (const targetId of new Set([...missing.values()].flat())) segments.push({ kind: "pending", key: `missing:${targetId}`, targetId });
  } else {
    for (const [id, references] of missing) reject(entries.get(id)!.source, `missing:${id}`, `This visual is incomplete: ${references.join(", ")} did not arrive.`);
  }
  if (segments.length === 0 && streaming) segments.push({ kind: "pending", key: "empty" });
  return segments;
}

// A small arithmetic parser: no eval, property access, calls or model-authored code.
function expressionValue(expression: string, values: Readonly<Record<string, number>>): number {
  if (expression.length > 240) throw new Error("Expression too long.");
  let position = 0;
  const space = () => { while (/\s/u.test(expression[position] ?? "") && position < expression.length) position++; };
  const take = (token: string) => { space(); if (expression[position] !== token) return false; position++; return true; };
  const primary = (): number => {
    space();
    if (take("(")) { const result = sum(); if (!take(")")) throw new Error("Missing parenthesis."); return result; }
    const rest = expression.slice(position), numeric = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/u.exec(rest);
    if (numeric) { position += numeric[0].length; return Number(numeric[0]); }
    const name = /^[a-zA-Z][a-zA-Z0-9_]*/u.exec(rest)?.[0];
    if (!name || !Object.prototype.hasOwnProperty.call(values, name)) throw new Error("Unknown input.");
    position += name.length; return values[name]!;
  };
  const power = (): number => { const value = primary(); return take("^") ? value ** unary() : value; };
  const unary = (): number => take("+") ? unary() : take("-") ? -unary() : power();
  const product = (): number => { let value = unary(); for (;;) { if (take("*")) value *= unary(); else if (take("/")) value /= unary(); else return value; } };
  const sum = (): number => { let value = product(); for (;;) { if (take("+")) value += product(); else if (take("-")) value -= product(); else return value; } };
  const result = sum(); space(); if (position !== expression.length) throw new Error("Invalid expression."); return result;
}
function isIntelligentUiExpression(expression: string, values: Readonly<Record<string, number>>): boolean {
  try { expressionValue(expression, values); return true; } catch { return false; }
}
export function evaluateIntelligentUiExpression(expression: string, values: Readonly<Record<string, number>>): number | null {
  try { const result = expressionValue(expression, values); return Number.isFinite(result) ? result : null; } catch { return null; }
}

/** One connected, explicitly illustrative example used by the model catalog. */
export const INTELLIGENT_UI_SCENARIO_EXAMPLE = [
  { id: "scenario", type: "group", title: "Explore a project estimate", dataLabel: "Example data", children: ["workspace", "assumptions"] },
  { id: "workspace", type: "grid", title: "Your scenario", columns: 2, children: ["estimate", "views"] },
  { id: "estimate", type: "calculator", title: "Estimate", dataLabel: "Example data", submitLabel: "Use this scenario", inputs: [
    { id: "hours", label: "Hours", control: "slider", value: 20, min: 1, max: 80, step: 1 },
    { id: "rate", label: "Hourly rate ($)", value: 75, min: 1, max: 500, step: 1 },
  ], outputs: [{ label: "Estimated cost", expression: "hours * rate", prefix: "$", precision: 0 }] },
  { id: "views", type: "tabs", title: "Explore the estimate", selectedId: "cost", items: [
    { id: "cost", label: "Cost", children: ["cost_chart"] }, { id: "plan", label: "Plan", children: ["next_steps"] },
  ] },
  { id: "cost_chart", type: "chart", title: "Cost comparison", calculatorId: "estimate", unit: "$", data: [
    { label: "Current estimate", value: 1500, expression: "hours * rate" },
    { label: "With 10% buffer", value: 1650, expression: "hours * rate * 1.1" },
  ] },
  { id: "next_steps", type: "checklist", title: "Refine the plan", items: [
    { id: "scope", label: "Confirm the scope", checked: false }, { id: "review", label: "Allow time for review", checked: false },
  ] },
  { id: "assumptions", type: "disclosure", title: "Assumptions", children: ["estimate_notes"] },
  { id: "estimate_notes", type: "card", title: "How this estimate works", body: "This example multiplies hours by an hourly rate. The buffer is illustrative. Edit the inputs to update the cost and chart; Use this scenario sends your chosen values to the agent." },
].map(component => JSON.stringify({ version: INTELLIGENT_UI_PROTOCOL_VERSION, event: "create", revision: 1, component }))
  .concat(["scenario", "workspace", "estimate", "views", "cost_chart", "next_steps", "assumptions", "estimate_notes"]
    .map(id => JSON.stringify({ version: INTELLIGENT_UI_PROTOCOL_VERSION, event: "complete", revision: 2, id }))).join("\n");

export const INTELLIGENT_UI_PROMPT = `Intelligent response UI:
Choose plain Markdown for simple answers. Use native UI when comparison, changing a scenario, exploring alternatives, or organizing a plan materially helps. Mix ordinary prose with a fenced praxa-ui block; preserve the explanation and cite factual sources in ordinary prose. Inside the block emit NDJSON: one complete JSON record per line, never an array or pretty-printed JSON. A record can render immediately. At most 24 unique components and 256 records per block. Do not wrap UI in another code fence.
Preferred protocol version 1: create with {"version":1,"event":"create","revision":1,"component":FULL_COMPONENT}; update that id with {"version":1,"event":"update","revision":2,"component":FULL_COMPONENT}; finish it with {"version":1,"event":"complete","revision":3,"id":"component_id"}. Revisions must increase. Updates contain a full validated snapshot of the same component type, not a patch. Complete seals that component. Keep component ids and input/item/tab ids stable so user edits and focus survive updates. A complete legacy component object remains supported. Publish a useful first snapshot before continuing tool work, update it with confirmed results, and complete after the last update. Never claim pending work succeeded.
Native components (no extra fields, URLs, authored styles, HTML, scripts, or arbitrary actions). Every component has id, type, title, optional description, and optional dataLabel: "Example data" or "User inputs". Mark invented illustrative values as Example data. Never invent live status, sources, freshness, or task confirmations.
{"id":"summary","type":"card","title":"Overview","body":"A concise explanation","items":["Optional point"]}
{"id":"stats","type":"metrics","title":"Key figures","items":[{"label":"Time","value":"20 min","detail":"Optional context"}]}
{"id":"compare","type":"table","title":"Compare options","columns":["Option","Cost"],"rows":[["A","$10"],["B","$20"]]}
{"id":"distribution","type":"chart","title":"Comparison","unit":"hours","data":[{"label":"A","value":3},{"label":"B","value":5}]}
{"id":"steps","type":"checklist","title":"Your plan","items":[{"id":"first","label":"First step","detail":"Optional context","checked":false}]}
{"id":"schedule","type":"timeline","title":"Schedule","items":[{"time":"9 AM","label":"Start","detail":"Optional context"}]}
{"id":"split","type":"calculator","title":"Bill splitter","inputs":[{"id":"bill","label":"Bill","value":120,"min":0,"max":10000,"step":1},{"id":"people","label":"People","value":4,"min":1,"max":30,"step":1}],"outputs":[{"label":"Each person pays","expression":"bill / people","prefix":"$","precision":2}]}
Layouts reference component ids rather than nesting objects: group has children:string[]; grid has children:string[] and columns:2|3; disclosure has children:string[] and optional open:boolean; tabs has items:[{id,label,children:string[]}] and optional selectedId. Each child belongs to only one layout and is rendered there, not repeated as another root. Tabs, disclosures and responsive grids use the host Cursor components. Do not make cycles, use duplicate children, or reference children that never arrive. Emit parents before children to reveal the layout progressively. Maximum nesting is eight levels.
Calculator input control may be "number" (default) or "slider"; supply meaningful min, max, and step. Outputs allow optional prefix, suffix and precision:0..6. Arithmetic allows only numbers, declared input ids, parentheses and + - * / ^. Explain assumptions and units. Inputs need min < max with defaults inside bounds. A chart can add calculatorId and an expression on each data item, using that calculator's inputs. Keep numeric value as the authored fallback. Linked charts update immediately from user edits. Table rows must match columns.
User drafts are preserved in this conversation separately from authored defaults. A checklist check is a user selection, never an authoritative completed task. Calculator/checklist submitLabel adds an explicit feedback button such as Use this scenario or Continue with this plan; clicking it sends validated chosen values to the agent. Editing inputs alone sends nothing. Do not solicit secrets. Feedback buttons are not approvals, booking/payment confirmations, or tool execution: use existing authenticated tools and approval/question mechanisms for real actions.
Selection recipes: use metrics for a few facts; a table for exact comparable values; a chart for magnitude or distribution; a timeline for ordered time; a checklist for user planning. Use a calculator plus bound chart for a what-if question. Use tabs for distinct views of one subject, disclosure for optional assumptions, and a two-column grid to put controls beside their results. Avoid layouts that add navigation without helping the task; use a simple card or plain text when sufficient.
One connected scenario explorer example (illustrative values, a slider and number field update the chart, tabs organize the views, disclosure holds assumptions, and the feedback button continues the chat):
${INTELLIGENT_UI_SCENARIO_EXAMPLE}
If the user asks for source code or a protocol example, use a json/text code fence so it stays literal. Keep output useful while tools run and ground every factual value in the tools, sources, or user inputs available.`;
