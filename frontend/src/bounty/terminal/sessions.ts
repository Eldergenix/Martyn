import type { NullwrightBridge, TerminalEvent } from "../../../../source/shared/nullwright";

// Shells by panel tab. A tab's view unmounts when you switch chats or move the tab, but its shell keeps running
// and its output is kept, so the view picks up where it left off. Closing the tab ends the shell.

type View = { write(data: string): void; exited(): void };
type Entry = { session?: string; starting?: Promise<void>; output: string; exited: boolean; pty: boolean; view?: View };

const keep = 512 * 1024;
const entries = new Map<string, Entry>();
const tabOf = new Map<string, string>();
const early = new Map<string, TerminalEvent[]>();
let bridge: NullwrightBridge | undefined;
let unlisten: (() => void) | undefined;

function deliver(tabId: string, event: TerminalEvent) {
  const entry = entries.get(tabId);
  if (!entry) return;
  if (event.data) { entry.output = (entry.output + event.data).slice(-keep); entry.view?.write(event.data); }
  if (event.exit) { entry.exited = true; tabOf.delete(event.id); entry.session = undefined; entry.view?.exited(); }
}

function listen(next: NullwrightBridge) {
  if (bridge === next && unlisten) return;
  unlisten?.();
  bridge = next;
  unlisten = next.onTerminal(event => {
    const tabId = tabOf.get(event.id);
    if (tabId) return deliver(tabId, event);
    // Output can arrive before the start call returns its id.
    const list = early.get(event.id) ?? [];
    if (list.length < 200) list.push(event);
    early.set(event.id, list);
    if (early.size > 20) early.delete(early.keys().next().value!);
  });
}

async function start(tabId: string, entry: Entry, cols: number, rows: number) {
  const started = await bridge!.terminalStart(cols, rows);
  if (entries.get(tabId) !== entry) { void bridge!.terminalStop(started.id); return; }
  entry.session = started.id; entry.pty = started.pty; entry.exited = false;
  tabOf.set(started.id, tabId);
  for (const event of early.get(started.id) ?? []) deliver(tabId, event);
  early.delete(started.id);
}

/** Shows a tab's shell in a view, starting the shell if the tab has none. Returns the output so far. */
export async function attach(next: NullwrightBridge, tabId: string, cols: number, rows: number, view: View) {
  listen(next);
  let entry = entries.get(tabId);
  if (!entry) { entry = { output: "", exited: false, pty: true }; entries.set(tabId, entry); }
  const replay = entry.output;
  entry.view = view;
  if (!entry.session && !entry.exited) {
    entry.starting ??= start(tabId, entry, cols, rows).finally(() => { if (entry) entry.starting = undefined; });
    await entry.starting;
  } else if (entry.session) void bridge!.terminalResize(entry.session, cols, rows);
  return { replay, exited: entry.exited, pty: entry.pty };
}

export function detach(tabId: string, view: View) {
  const entry = entries.get(tabId);
  if (entry?.view === view) entry.view = undefined;
}

export function restart(tabId: string, cols: number, rows: number) {
  const entry = entries.get(tabId);
  if (!entry || !bridge || entry.session || entry.starting) return;
  entry.output = "";
  entry.exited = false;
  entry.starting = start(tabId, entry, cols, rows).finally(() => { entry.starting = undefined; });
}

export function send(tabId: string, data: string) {
  const session = entries.get(tabId)?.session;
  if (session) void bridge?.terminalWrite(session, data);
}

export function resize(tabId: string, cols: number, rows: number) {
  const session = entries.get(tabId)?.session;
  if (session) void bridge?.terminalResize(session, cols, rows);
}

/** Ends the tab's shell. Called when its panel tab closes; does nothing for other tabs. */
export function closeTerminal(tabId: string) {
  const entry = entries.get(tabId);
  if (!entry) return;
  entries.delete(tabId);
  if (entry.session) { tabOf.delete(entry.session); void bridge?.terminalStop(entry.session); }
}
