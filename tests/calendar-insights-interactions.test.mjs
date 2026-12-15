import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { MessageChannel } from "node:worker_threads";
import { build } from "esbuild";
import { Window } from "happy-dom";

test("Calendar open-time actions prepare current bounded drafts and require explicit Save", async t => {
  const priorZone = process.env.TZ;
  process.env.TZ = "America/New_York";
  const NativeDate = Date;
  const clock = { now: NativeDate.parse("2026-10-07T17:00:00Z") };
  class CurrentDate extends NativeDate {
    constructor(...args) { if (args.length) super(...args); else super(clock.now); }
    static now() { return clock.now; }
  }
  const browser = new Window({ url: "https://calendar.test" });
  const channels = [];
  class TestMessageChannel extends MessageChannel {
    constructor() { super(); channels.push(this); }
  }
  const globals = new Map();
  for (const [name, value] of Object.entries({
    window: browser, document: browser.document, navigator: browser.navigator,
    HTMLElement: browser.HTMLElement, HTMLInputElement: browser.HTMLInputElement,
    Date: CurrentDate, MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true,
    setInterval: browser.setInterval.bind(browser), clearInterval: browser.clearInterval.bind(browser),
  })) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const temporary = await mkdtemp(path.join(os.tmpdir(), "praxa-calendar-insights-ui-"));
  let mounted;
  t.after(async () => {
    mounted?.unmount();
    await browser.happyDOM.close();
    for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    if (priorZone == null) delete process.env.TZ; else process.env.TZ = priorZone;
    await rm(temporary, { recursive: true, force: true });
  });
  const output = path.join(temporary, "calendar.mjs");
  await build({
    stdin: { contents: `
      import { act, createElement } from "react";
      import { createRoot } from "react-dom/client";
      import { CalendarPage } from "./frontend/src/production/codex-workspace/CalendarPage";
      import { CalendarEventEditor } from "./frontend/src/production/codex-workspace/CalendarEventEditor";
      import { PageInsightsProvider, PageInsightsFrame } from "./frontend/src/production/codex-workspace/PageInsights";
      export { act };
      async function mount(element) {
        const container = document.createElement("div"); document.body.append(container);
        const root = createRoot(container);
        await act(async () => root.render(element));
        return { container, unmount() { act(() => root.unmount()); container.remove(); } };
      }
      export function mountPage(bridge, onOpenExternal) {
        return mount(createElement(PageInsightsProvider, { ownerKey: "calendar-owner", pageId: "calendar" },
          createElement(CalendarPage, { bridge, onOpenExternal }), createElement(PageInsightsFrame)));
      }
      export function mountEditor(props) { return mount(createElement(CalendarEventEditor, props)); }
    `, resolveDir: process.cwd(), loader: "tsx", sourcefile: "calendar-insights-fixture.tsx" },
    outfile: output, bundle: true, format: "esm", platform: "node", target: "node22", jsx: "automatic", loader: { ".css": "empty" },
  });
  const { act, mountPage, mountEditor } = await import(pathToFileURL(output).href);
  const writeInput = async (input, value) => {
    assert.ok(input);
    await act(async () => {
      Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, "value").set.call(input, value);
      input.dispatchEvent(new browser.Event("input", { bubbles: true }));
      input.dispatchEvent(new browser.Event("change", { bubbles: true }));
    });
  };
  const field = label => [...mounted.container.querySelectorAll("input, select, button")].find(node => node.getAttribute("aria-label") === label);
  const submit = () => act(async () => mounted.container.querySelector('[role="dialog"] form').dispatchEvent(new browser.Event("submit", { bubbles: true, cancelable: true })));
  const calendars = [{ id: "home", name: "Home", color: "#112233" }, { id: "work", name: "Work", color: "#334455" }];
  const event = overrides => ({ id: "event", calendarId: "work", title: "Meeting", start: "2026-10-07T18:00:00Z", end: "2026-10-07T19:00:00Z", allDay: false, timeZone: "America/New_York", location: "", notes: "", url: "", kind: "meeting", recurrence: "none", repeatUntil: null, alertMinutes: null, availability: "busy", attendees: [], updatedAt: "2026-10-07T16:00:00Z", ...overrides });
  let snapshot = { calendars, events: [
    event({ id: "hidden", calendarId: "home", start: "2026-10-07T16:00:00Z", end: "2026-10-08T03:00:00Z" }),
    event({ id: "first" }), event({ id: "second", start: "2026-10-07T19:45:00Z", end: "2026-10-07T20:00:00Z" }),
    event({ id: "earlier-overnight", title: "Earlier overnight", start: "2026-10-08T02:00:00Z", end: "2026-10-08T05:00:00Z" }),
    event({ id: "overnight-review", title: "Overnight review", start: "2026-10-07T03:30:00Z", end: "2026-10-07T06:00:00Z", recurrence: "daily", url: "https://calendar.test/overnight" }),
  ] };
  const mutations = [], openedLinks = [];
  mounted = await mountPage({ dispatch: async (action, args) => {
    if (action === "snapshot") return snapshot;
    mutations.push({ action, args });
    assert.equal(action, "createEvent");
    snapshot = { ...snapshot, events: [...snapshot.events, event({ ...args, id: "saved", updatedAt: new Date().toISOString() })] };
    return snapshot;
  } }, async url => { openedLinks.push(url); });
  await act(async () => field("Show Home").click());
  const openTime = () => [...mounted.container.querySelectorAll('button[aria-label^="Create event in open time:"]')];
  assert.ok(openTime().length > 0);
  clock.now = NativeDate.parse("2026-10-07T17:07:20Z");
  await act(async () => openTime()[0].click());
  assert.equal(field("Start time").value, "13:08", "Click rechecks Now, rounding forward to an editable minute");
  assert.equal(field("End time").value, "14:00", "The draft ends before the next busy event");
  assert.equal(field("Calendar").value, "work", "A hidden default calendar is not used for an open-time draft");
  assert.deepEqual(mutations, [], "Opening a draft never saves it");
  await act(async () => field("Close event editor").click());
  assert.equal(mounted.container.querySelector('[role="dialog"]'), null);
  assert.deepEqual(mutations, [], "Closing an untouched draft does not save it");
  const expired = openTime()[0];
  clock.now = NativeDate.parse("2026-10-07T18:29:20Z");
  await act(async () => expired.click());
  assert.equal(mounted.container.querySelector('[role="dialog"]'), null, "An elapsed displayed gap cannot open an event in the past");
  assert.match(mounted.container.querySelector('[role="status"]').textContent, /open time has changed/);
  assert.deepEqual(mutations, []);
  await act(async () => openTime()[0].click());
  assert.equal(field("Start time").value, "15:00");
  assert.equal(field("End time").value, "15:45");
  await writeInput(field("Event title"), "Focus");
  await submit();
  assert.equal(mutations.length, 1);
  assert.equal(mutations[0].args.calendarId, "work");
  assert.equal(mutations[0].args.title, "Focus");
  assert.equal(mutations[0].args.start, "2026-10-07T19:00:00.000Z");
  assert.equal(mutations[0].args.end, "2026-10-07T19:45:00.000Z");
  assert.equal(mounted.container.querySelector('[role="dialog"]'), null);

  const inspectedDayLabel = new Date("2026-10-08T12:00:00Z").toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  await act(async () => field(inspectedDayLabel).click());
  const insights = () => mounted.container.querySelector(".cw-page-insights");
  const insightAction = text => [...insights().querySelectorAll("button")].find(button => button.textContent === text);
  const eventsOnDay = [...insights().querySelectorAll(".cw-page-insights__section")].find(section => section.querySelector("h3")?.textContent.startsWith("Events on this day"));
  const overnightRow = [...eventsOnDay.querySelectorAll(".cw-page-insights__row")].find(row => row.title.startsWith("Overnight review\n"));
  assert.ok(overnightRow);
  assert.equal(overnightRow.getAttribute("aria-pressed"), "false", "The later overnight row is not the automatic first selection");
  await act(async () => overnightRow.click());
  const beforeReveal = [...mutations];
  await act(async () => insightAction("Show on calendar").click());
  const dayView = [...mounted.container.querySelectorAll('[aria-label="Calendar view"] button')].find(button => button.textContent === "Day");
  assert.equal(dayView.getAttribute("aria-pressed"), "true");
  const selectedAgenda = mounted.container.querySelector('[aria-label="Events on this day"] button[aria-pressed="true"]');
  assert.match(selectedAgenda.textContent, /Overnight review/);
  const dayDetail = mounted.container.querySelector(".calendar-detail-content");
  assert.equal(dayDetail.querySelector("h2").textContent, "Overnight review");
  assert.ok(dayDetail.textContent.includes(inspectedDayLabel), "Reveal retains the second day being inspected instead of jumping to the occurrence start day");
  assert.equal(browser.document.activeElement.dataset.occurrenceKey, "overnight-review:2026-10-08T03:30:00.000Z", "Reveal focuses the chosen occurrence's actual event chip");
  assert.equal(mounted.container.querySelector(".calendar-time-scroll").scrollTop, 0, "Reveal brings the overnight occurrence clipped to the inspected day's start into view");
  assert.equal(mounted.container.querySelector('[role="dialog"]'), null);
  assert.deepEqual(mutations, beforeReveal);
  assert.deepEqual(openedLinks, []);
  await act(async () => insightAction("Open event").click());
  assert.equal(field("Event title").value, "Overnight review");
  assert.equal(field("Edit repeating event").value, "occurrence");
  assert.equal(field("Start date").value, "2026-10-07", "Explicit Open uses this occurrence instead of the series base date");
  assert.equal(field("Start time").value, "23:30");
  assert.equal(field("End date").value, "2026-10-08");
  assert.equal(field("End time").value, "02:00");
  await act(async () => field("Close event editor").click());
  assert.equal(mounted.container.querySelector('[role="dialog"]'), null);
  assert.deepEqual(mutations, beforeReveal);
  assert.deepEqual(openedLinks, []);
  mounted.unmount(); mounted = null;

  const saved = [];
  const props = { event: null, initialDate: new Date("2026-11-01T06:15:00Z"), initialEndDate: new Date("2026-11-01T06:45:00Z"), calendars, busy: false, error: null, onClose() {}, onSave: async input => { saved.push(input); } };
  mounted = await mountEditor(props);
  assert.equal(field("Start time").value, "01:15");
  assert.equal(field("End time").value, "01:45");
  await writeInput(field("Event title"), "Second fold");
  await submit();
  assert.equal(saved[0].start, "2026-11-01T06:15:00.000Z");
  assert.equal(saved[0].end, "2026-11-01T06:45:00.000Z", "Unchanged repeated wall times retain the real second-fold instants");
  await writeInput(field("End time"), "02:00");
  await submit();
  assert.equal(saved[1].start, "2026-11-01T06:15:00.000Z");
  assert.equal(saved[1].end, "2026-11-01T07:00:00.000Z", "An edited endpoint uses the user's new time instead of retaining the draft bound");
  mounted.unmount(); mounted = null;

  mounted = await mountEditor({ ...props, initialDate: new Date("2026-10-07T17:00:00Z"), initialEndDate: new Date(NaN) });
  assert.equal(field("Start time").value, "13:00");
  assert.equal(field("End time").value, "14:00", "An invalid bound retains the existing default duration");
  mounted.unmount(); mounted = null;
  mounted = await mountEditor({ ...props, initialAllDay: true, initialDate: new Date("2026-10-07T17:00:00Z"), initialEndDate: new Date("2026-10-09T17:00:00Z") });
  assert.equal(field("Last day of event (inclusive)").value, "2026-10-07", "A timed draft bound cannot lengthen a new all-day event");
});
