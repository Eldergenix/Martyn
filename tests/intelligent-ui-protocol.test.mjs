import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-intelligent-ui-protocol-"));
const outfile = path.join(temporary, "protocol.mjs");
await build({ entryPoints: ["source/shared/intelligent-ui.ts"], outfile, bundle: true,
  format: "esm", platform: "node", target: "node22" });
const { compileIntelligentUi, intelligentUiComponentSchema, intelligentUiSubmissionSchema,
  evaluateIntelligentUiExpression, INTELLIGENT_UI_SCENARIO_EXAMPLE, INTELLIGENT_UI_MAX_SOURCE } = await import(pathToFileURL(outfile).href);
after(() => rm(temporary, { recursive: true, force: true }));

const card = { id: "summary", type: "card", title: "Summary", body: "First result" };
const calculator = { id: "estimate", type: "calculator", title: "Estimate", inputs: [
  { id: "hours", label: "Hours", value: 20, min: 1, max: 80, step: 1, control: "slider" },
  { id: "rate", label: "Rate", value: 75, min: 1, max: 500 },
], outputs: [{ label: "Cost", expression: "hours * rate", prefix: "$", precision: 0 }], submitLabel: "Use this scenario" };
const line = value => JSON.stringify(value);
const create = component => ({ version: 1, event: "create", revision: 1, component });
const update = (component, revision = 2) => ({ version: 1, event: "update", revision, component });
const compile = (records, streaming = false) => compileIntelligentUi(records.map(line).join("\n"), streaming);
const rendered = segments => segments.filter(segment => segment.kind === "component");

test("versioned snapshots preserve stable identity and last valid data until completion", () => {
  const first = create(card), changed = update({ ...card, body: "Confirmed result" });
  const initial = compile([first], true)[0];
  const partial = compileIntelligentUi(line(first) + "\n" + line(changed).slice(0, 50), true);
  assert.equal(rendered(partial)[0].key, initial.key);
  assert.equal(rendered(partial)[0].component.body, "First result");
  assert.equal(partial.at(-1).kind, "pending");
  const improved = compile([first, changed], true);
  assert.equal(rendered(improved).length, 1);
  assert.equal(improved[0].key, initial.key);
  assert.equal(improved[0].revision, 2);
  assert.equal(improved[0].component.body, "Confirmed result");
  const malformed = compile([first, changed, update({ ...card, body: 42 }, 3)], true);
  assert.equal(rendered(malformed)[0].component.body, "Confirmed result");
  assert.equal(malformed.at(-1).kind, "source");
  assert.match(malformed.at(-1).message, /invalid/i);
  const complete = compile([first, changed, { version: 1, event: "complete", revision: 3, id: card.id }]);
  assert.equal(complete.length, 1);
  assert.equal(complete[0].status, "complete");
  assert.equal(complete[0].revision, 3);
});

test("stale, unidentified, type-changing, and sealed updates cannot replace valid UI", () => {
  const first = create(card);
  for (const invalid of [
    update({ ...card, body: "Stale" }, 1),
    create({ ...card, body: "Duplicate" }),
    update({ ...card, id: "unknown" }),
    update({ id: card.id, type: "metrics", title: "Wrong type", items: [{ label: "Cost", value: "$1" }] }),
    { version: 1, event: "complete", id: card.id, revision: 1 },
    { version: 2, event: "update", component: { ...card, body: "Unsupported version" }, revision: 2 },
  ]) {
    const result = compile([first, invalid]);
    assert.equal(rendered(result)[0].component.body, card.body);
    assert.equal(rendered(result)[0].revision, 1);
    assert.equal(result.at(-1).kind, "source");
  }
  const sealed = compile([first, { version: 1, event: "complete", id: card.id, revision: 2 }, update({ ...card, body: "After completion" }, 3)]);
  assert.equal(rendered(sealed)[0].component.body, card.body);
  assert.equal(rendered(sealed)[0].status, "complete");
  assert.equal(sealed.at(-1).kind, "source");
  const legacy = compile([card, card]);
  assert.equal(legacy[0].revision, 0);
  assert.equal(legacy[0].status, "complete");
  assert.equal(legacy.at(-1).kind, "source");
});

test("forward layouts remain available as children arrive and reject cycles or duplicate ownership", () => {
  const group = { id: "layout", type: "group", title: "Result", children: [card.id] };
  const awaiting = compile([create(group)], true);
  assert.equal(awaiting[0].component.id, group.id);
  assert.equal(awaiting[1].targetId, card.id);
  const complete = compile([create(group), create(card)]);
  assert.equal(complete.length, 2);
  assert.deepEqual(rendered(complete).map(segment => segment.component.id), [group.id, card.id]);
  const missing = compile([create(group)]);
  assert.equal(missing[0].component.id, group.id);
  assert.match(missing.at(-1).message, /did not arrive/);
  const cycle = compile([create(group), create({ ...group, id: card.id, children: [group.id] })]);
  assert.equal(rendered(cycle).length, 1);
  assert.match(cycle.find(segment => segment.kind === "source").message, /cycle/);
  const duplicate = compile([create(group), create(card), create({ ...group, id: "other_layout" })]);
  assert.equal(rendered(duplicate).length, 2);
  assert.match(duplicate.at(-1).message, /one layout/);
  assert.equal(intelligentUiComponentSchema.safeParse({ id: "views", type: "tabs", title: "Views", selectedId: "missing", items: [{ id: "cost", label: "Cost", children: [card.id] }] }).success, false);
});

test("chart bindings resolve only declared inputs and reject unsafe or broken updates", () => {
  const chart = { id: "cost", type: "chart", title: "Cost", calculatorId: calculator.id,
    data: [{ label: "Estimate", value: 1500, expression: "hours * rate" }] };
  const valid = compile([create(chart), create(calculator)]);
  assert.equal(valid.length, 2);
  assert.equal(evaluateIntelligentUiExpression(chart.data[0].expression, { hours: 30, rate: 75 }), 2250);
  for (const expression of ["hours * missing", "Math.max(hours, 1)", "hours.constructor", "globalThis.pwned = 1"]) {
    const rejected = compile([create(calculator), create({ ...chart, data: [{ ...chart.data[0], expression }] })]);
    assert.equal(rendered(rejected).length, 1);
    assert.match(rejected.at(-1).message, /expression/);
  }
  const changedInputs = update({ ...calculator, inputs: [{ id: "days", label: "Days", value: 3, min: 1, max: 10 }], outputs: [{ label: "Days", expression: "days" }] });
  const retained = compile([create(calculator), create(chart), changedInputs]);
  assert.equal(rendered(retained)[0].component.inputs[0].id, "hours");
  assert.equal(retained.at(-1).kind, "source");
  assert.equal(intelligentUiComponentSchema.safeParse({ ...chart, calculatorId: undefined }).success, false);
});

test("oversized appended updates retain the bounded valid prefix", () => {
  const first = line(create(card));
  const result = compileIntelligentUi(first + "\n" + "x".repeat(INTELLIGENT_UI_MAX_SOURCE), true);
  assert.equal(rendered(result)[0].component.body, card.body);
  assert.equal(result.at(-1).kind, "source");
  assert.match(result.at(-1).message, /size limit/);
});

test("feedback payloads are strict bounded selections and the connected example resolves", () => {
  const selection = { componentId: calculator.id, title: calculator.title, type: "calculator", values: { hours: 30, rate: 75 } };
  assert.equal(intelligentUiSubmissionSchema.safeParse(selection).success, true);
  for (const invalid of [
    { ...selection, onSubmit: "https://example.test" },
    { ...selection, values: { hours: Infinity } },
    { ...selection, values: { hours: { code: "alert(1)" } } },
    { ...selection, values: {} },
    { ...selection, values: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`input_${i}`, i])) },
  ]) assert.equal(intelligentUiSubmissionSchema.safeParse(invalid).success, false);
  const example = compileIntelligentUi(INTELLIGENT_UI_SCENARIO_EXAMPLE);
  assert.equal(example.length, 8);
  assert.ok(example.every(segment => segment.kind === "component" && segment.status === "complete"));
  assert.ok(example.some(segment => segment.component.type === "calculator" && segment.component.inputs.some(input => input.control === "slider")));
  assert.ok(example.some(segment => segment.component.type === "tabs"));
  assert.ok(example.some(segment => segment.component.type === "chart" && segment.component.calculatorId));
  assert.equal(intelligentUiComponentSchema.safeParse({ ...card, dataLabel: "Live data" }).success, false);
});
