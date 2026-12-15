# Codex thread parity, chat minimap, duotone tooltips — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the Praxa renderer a Codex-exact conversation thread (message, thinking, search, activity, source chips, actions), a Codex-style left-gutter chat minimap, and one duotone tooltip surface for every tooltip, while the Appearance theme pipeline keeps working.

**Architecture:** Three new leaf units (duotone tooltip surface + title delegate; minimap model + rail; web-search/worked-for rows) plug into the existing `ConversationTranscript`, `FloatingSurface`, and transcript window owners. Everything visual is expressed through the `--cursor-*`/`--codex-*` tokens that `appearance-preferences.ts` rewrites. No new dependencies.

**Tech Stack:** React 19 + TypeScript (Vite, `frontend/tsconfig.json`, strict), plain CSS modules per feature, `node --test` with esbuild + happy-dom (`tests/*.test.mjs`).

**Spec:** `docs/superpowers/specs/2026-10-10-codex-thread-minimap-duotone-tooltip-design.md`

## Global Constraints

- Not a git repository: there are no commits. Each task ends by running its tests; the before/after diff for review is produced in Task 8 from the snapshot in `/private/tmp/claude-501/.../scratchpad/before`.
- Colours only through tokens: `--cursor-text-primary|secondary|tertiary`, `--cursor-base`, `--cursor-bg-elevated|quaternary|quinary|tertiary`, `--cursor-stroke-secondary|tertiary`, `--glass-surface-background`, `--glass-blur`, `--cursor-box-shadow-md`. Alpha tints are `color-mix(in srgb, var(--cursor-text-primary) N%, transparent)`.
- Chat font metrics come from `--codex-chat-font-size` (default 14px; Appearance overrides it) and `--conversation-*` vars already defined in `dot-messages.css`.
- Codex geometry is copied verbatim from the extracted sources listed in the spec §1; do not "round" values.
- Reduced motion: every new animation honours `html[data-praxa-reduce-motion="on"]` and `@media (prefers-reduced-motion: reduce)` with the existing `html:not([data-praxa-reduce-motion="off"])` guard.
- Tests follow the repo pattern: esbuild bundles a `stdin` fixture that imports the TSX, `happy-dom` provides `window`, `act` from React, `loader: { ".css": "empty", ".svg": "dataurl" }`.
- Existing tests that pin the previous orb-in-thinking-row design are migrated, not deleted (Task 4), and the migration is reported.
- Run checks from the repo root: `node --test tests/<file>.test.mjs`, `npm run typecheck`, `npm run frontend:build`.

## Review Focus

1. A `title` on an element that is removed while its tooltip is open (streaming re-render) must close the tooltip without throwing — pinned in Task 2 ("removal closes").
2. A minimap click on a turn whose row is not mounted (virtualized window of 60+ entries) must still land with the row's top 16px below the header inset — pinned in Task 7 ("unmounted target").
3. The "Worked for" disclosure must never collapse a turn that is still running or that ended with a failed/aborted outcome — pinned in Task 5 ("in-progress stays expanded", "failed turn stays expanded").
4. Appearance overrides (`--codex-chat-font-size: 17px`, custom `--cursor-base`) must scale the thread, tooltip and rail without hard-coded colours — pinned in Task 6 ("tokens only" grep test).
5. A web-search activity whose status is `failed`/`incomplete` must render the failure label, not "Searched the web" — pinned in Task 3.

## File structure

New
- `frontend/src/recovered/ui/duotone-tooltip.tsx` — `DuotoneTooltipSurface` (presentational) and `resolveDuotoneTooltipContent` (compact/rich decision).
- `frontend/src/recovered/ui/duotone-tooltip.css` — surface styles.
- `frontend/src/recovered/ui/title-tooltip-delegate.tsx` — `TitleTooltipDelegate`, `readTitleTooltip`, `formatKeyShortcuts`.
- `frontend/src/recovered/features/conversation/workspace/transcript-web-search.tsx` — `TranscriptWebSearchRow`, `responseActivityRows`.
- `frontend/src/recovered/features/conversation/workspace/turn-activity-disclosure.tsx` — `projectTurnActivity`, `TurnActivityDisclosure`.
- `frontend/src/recovered/features/conversation/workspace/conversation-minimap-model.ts` — `projectMinimapTurns`, `MINIMAP_MIN_TURNS`, `MINIMAP_GROUP_SIZE`, `minimapCurrentRange`.
- `frontend/src/recovered/features/conversation/workspace/conversation-minimap.tsx` — `ConversationMinimap`.
- `frontend/src/recovered/features/conversation/workspace/conversation-minimap.css`.
- `tests/duotone-tooltip.test.mjs`, `tests/conversation-minimap.test.mjs`, `tests/codex-thread-presentation.test.mjs`.

Modified
- `frontend/src/recovered/ui/sand-floating-primitives.tsx` — `SandTooltip` renders the duotone surface; export `SandAnchoredTooltip`.
- `frontend/src/recovered/ui/sand-floating-primitives.css`, `desktop-controls.css` — drop old `.ui-menu__tooltip` chrome.
- `frontend/src/production/codex-workspace/workspace.css` — drop `.cw-navigation-tooltip` pill rule.
- `frontend/src/recovered/features/conversation/workspace/context-reference-chip.css` — drop `.ui-menu__tooltip:has(.cw-context-tooltip)` rule.
- `frontend/src/production/ProductionRenderer.tsx` — mount `<TitleTooltipDelegate />`.
- `frontend/src/production/codex-workspace/WorkspaceNavigation.tsx`, `frontend/src/recovered/features/permissions/approval-decisions.tsx`, `frontend/src/recovered/features/conversation/workspace/message-markdown-renderer.tsx`, `.../context-reference-chip.tsx` — new `SandTooltip` props.
- `source/shared/inference-response-metadata.ts` — capture the web-search query as `label`.
- `frontend/src/recovered/features/conversation/workspace/transcript.tsx` — thinking row, streaming placeholder, activity rows, worked-for, minimap mount, `data-turn-key`.
- `.../transcript-window.tsx` — `scrollToEntry(id, { align })`.
- `.../transcript-tool-group.tsx` — Codex connector column markup.
- `.../response-sources.tsx|css` — Codex source pills.
- `.../transcript-thinking-content.css`, `.../transcript-tool-content.css`, `.../activity-disclosure.css`, `.../streaming-message-reveal.css`, `.../conversation-surface.css`, `frontend/src/production/codex-workspace/dot-messages.css`, `.../cards/transcript-card/message-action-ui.css` — Codex metrics.
- `frontend/src/production/codex-workspace/REFERENCE.md` — addendum.
- `tests/user-message-content.test.mjs` — orb lifecycle test migrated to a standalone orb host.

---

### Task 1: Duotone tooltip surface and `SandTooltip` integration

**Files:**
- Create: `frontend/src/recovered/ui/duotone-tooltip.tsx`
- Create: `frontend/src/recovered/ui/duotone-tooltip.css`
- Modify: `frontend/src/recovered/ui/sand-floating-primitives.tsx:326-390` (`SandTooltipProps`, `SandTooltip`)
- Modify: `frontend/src/recovered/ui/sand-floating-primitives.css:24-32` (`.ui-menu__tooltip`)
- Modify: `frontend/src/recovered/ui/desktop-controls.css:269`
- Modify: `frontend/src/production/codex-workspace/workspace.css:72`
- Modify: `frontend/src/recovered/features/conversation/workspace/context-reference-chip.css:79-80`
- Test: `tests/duotone-tooltip.test.mjs`

**Interfaces:**
- Produces: `DuotoneTooltipSurface({ title: ReactNode; aside?: ReactNode; description?: ReactNode; className?: string }): ReactNode` rendering `div.duo-tooltip[data-variant="compact"|"rich"]`.
- Produces: `resolveDuotoneTooltipContent(input: { content?: ReactNode; title?: ReactNode; aside?: ReactNode; description?: ReactNode; accessibleName?: string }): { title: ReactNode; aside?: ReactNode; description?: ReactNode; variant: "compact" | "rich" }`.
- Produces: `SandTooltip` accepts `title`, `aside`, `description` in addition to the legacy `content`.

- [ ] **Step 1: Write the failing test**

Create `tests/duotone-tooltip.test.mjs`:

```js
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { build } from "esbuild";
import { MessageChannel } from "node:worker_threads";
import { Window } from "happy-dom";

const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-duotone-tooltip-"));
const output = path.join(directory, "duotone.mjs");
after(() => rm(directory, { recursive: true, force: true }));
await build({
  stdin: { contents: `
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DuotoneTooltipSurface, resolveDuotoneTooltipContent } from "./frontend/src/recovered/ui/duotone-tooltip.tsx";
import { SandTooltip } from "./frontend/src/recovered/ui/sand-floating-primitives.tsx";
export { act, createElement, resolveDuotoneTooltipContent };
export function renderSurface(props) { return renderToStaticMarkup(createElement(DuotoneTooltipSurface, props)); }
export async function mountTooltip(props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const render = next => act(async () => root.render(createElement(SandTooltip, next, createElement("button", { type: "button", "aria-label": "Copy response" }, "Copy"))));
  await render(props);
  return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
`, resolveDir: process.cwd(), sourcefile: "duotone-fixture.tsx", loader: "tsx" },
  outfile: output, bundle: true, format: "esm", platform: "node", mainFields: ["module", "main"],
  target: "node22", jsx: "automatic", loader: { ".css": "empty", ".svg": "dataurl" },
});
const browser = new Window({ url: "https://tooltip.test" });
const channels = [];
class TestMessageChannel extends MessageChannel { constructor() { super(); channels.push(this); } }
const globals = new Map();
for (const [name, value] of Object.entries({ window: browser, document: browser.document, navigator: browser.navigator, Node: browser.Node, Element: browser.Element, HTMLElement: browser.HTMLElement,
  ResizeObserver: browser.ResizeObserver, MutationObserver: browser.MutationObserver, getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser), cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  MessageChannel: TestMessageChannel, IS_REACT_ACT_ENVIRONMENT: true })) {
  globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const { renderSurface, resolveDuotoneTooltipContent, mountTooltip, act } = await import(pathToFileURL(output).href);
after(async () => {
  await browser.happyDOM.close();
  for (const channel of channels) { channel.port1.close(); channel.port2.close(); }
  for (const [name, descriptor] of globals) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
});

test("the duotone surface keeps two tones: band title above a card description, or a lip above a compact title", () => {
  const rich = renderSurface({ title: "Weekly summary", aside: "Last 7 days", description: "Visits grew 18%." });
  assert.match(rich, /class="duo-tooltip" data-variant="rich"/);
  assert.match(rich, /duo-tooltip__band[^>]*>.*duo-tooltip__title[^>]*>Weekly summary<.*duo-tooltip__aside[^>]*>Last 7 days</s);
  assert.match(rich, /duo-tooltip__card[^>]*>Visits grew 18%\.</);
  const compact = renderSurface({ title: "Copy" });
  assert.match(compact, /data-variant="compact"/);
  assert.match(compact, /duo-tooltip__band[^>]*>(?:(?!duo-tooltip__title).)*<\/div>/s, "a compact band holds no title");
  assert.match(compact, /duo-tooltip__card[^>]*>Copy</);
  assert.doesNotMatch(compact, /duo-tooltip__aside/);
});

test("legacy content maps onto the surface without losing the accessible name", () => {
  assert.deepEqual(resolveDuotoneTooltipContent({ content: "Reply" }), { title: "Reply", variant: "compact" });
  const rich = resolveDuotoneTooltipContent({ content: "https://example.com/a/very/long/path", accessibleName: "Open link" });
  assert.equal(rich.variant, "rich"); assert.equal(rich.title, "Open link"); assert.equal(rich.description, "https://example.com/a/very/long/path");
  const multiline = resolveDuotoneTooltipContent({ content: "Read by A\nRead by B", accessibleName: "Read 10:42" });
  assert.equal(multiline.variant, "rich"); assert.equal(multiline.description, "Read by A\nRead by B");
  assert.equal(resolveDuotoneTooltipContent({ title: "Branch", aside: "⌘⇧B" }).variant, "compact");
});

test("SandTooltip renders the duotone surface in its popup and still describes the trigger", async t => {
  const view = await mountTooltip({ title: "Copy response", aside: "⌘C", open: true });
  t.after(() => view.unmount());
  const popup = document.querySelector('[data-component="tooltip-popup"]');
  assert.ok(popup, "the floating surface is portaled");
  assert.ok(popup.querySelector(".duo-tooltip[data-variant='compact'] .duo-tooltip__card"));
  assert.equal(popup.querySelector(".duo-tooltip__aside").textContent, "⌘C");
  const trigger = view.container.querySelector("button");
  assert.equal(trigger.getAttribute("aria-describedby"), popup.id);
  assert.equal(popup.classList.contains("ui-menu__tooltip"), true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/duotone-tooltip.test.mjs`
Expected: FAIL — esbuild cannot resolve `./frontend/src/recovered/ui/duotone-tooltip.tsx`.

- [ ] **Step 3: Write the surface**

Create `frontend/src/recovered/ui/duotone-tooltip.tsx`:

```tsx
import type { ReactNode } from "react";
import "./duotone-tooltip.css";

export type DuotoneTooltipVariant = "compact" | "rich";

export interface DuotoneTooltipContent {
  readonly title: ReactNode;
  readonly aside?: ReactNode;
  readonly description?: ReactNode;
  readonly variant: DuotoneTooltipVariant;
}

/** Notra's duotone tooltip: a muted band tucked behind the content card. */
export const DUOTONE_COMPACT_LIMIT = 60;

function isShortLabel(value: unknown): value is string {
  return typeof value === "string" && value.length <= DUOTONE_COMPACT_LIMIT && !/[\r\n]/u.test(value);
}

/** Legacy `content` becomes the compact title; long or multi-line text becomes the card under the trigger's name. */
export function resolveDuotoneTooltipContent({ content, title, aside, description, accessibleName }: {
  readonly content?: ReactNode;
  readonly title?: ReactNode;
  readonly aside?: ReactNode;
  readonly description?: ReactNode;
  readonly accessibleName?: string;
}): DuotoneTooltipContent {
  if (title != null) {
    return { title, ...(aside == null ? {} : { aside }), ...(description == null ? {} : { description }), variant: description == null ? "compact" : "rich" };
  }
  if (content == null) return { title: accessibleName ?? "", variant: "compact" };
  if (isShortLabel(content) || typeof content !== "string") return { title: content, ...(aside == null ? {} : { aside }), variant: "compact" };
  return { title: accessibleName ?? content.split(/\r?\n/u, 1)[0] ?? "", ...(aside == null ? {} : { aside }), description: content, variant: "rich" };
}

export function DuotoneTooltipSurface({ title, aside, description, className = "" }: {
  readonly title: ReactNode;
  readonly aside?: ReactNode;
  readonly description?: ReactNode;
  readonly className?: string;
}): ReactNode {
  const rich = description != null;
  return <div className={`duo-tooltip${className ? ` ${className}` : ""}`} data-variant={rich ? "rich" : "compact"}>
    <div className="duo-tooltip__band">
      {rich ? <span className="duo-tooltip__title">{title}</span> : null}
      {aside == null ? null : <span className="duo-tooltip__aside">{aside}</span>}
    </div>
    <div className="duo-tooltip__card">{rich ? description : title}</div>
  </div>;
}
```

- [ ] **Step 4: Write the stylesheet**

Create `frontend/src/recovered/ui/duotone-tooltip.css`:

```css
/* Notra duotone tooltip (apps/ui/src/components/duotone-tooltip.astro) on
 * Cursor Glass materials. The band sits behind the card by 20px. */
.duo-tooltip {
  --duo-band: color-mix(in srgb, var(--cursor-base) 6%, var(--cursor-bg-elevated));
  --duo-card: var(--glass-surface-background, var(--cursor-bg-elevated));
  --duo-border: var(--cursor-stroke-secondary);
  --duo-radius: 16px;
  --duo-overlap: 20px;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: max-content;
  max-width: min(320px, calc(100vw - 16px));
  color: var(--cursor-text-primary);
  font-family: var(--cursor-font-family-sans);
  text-align: start;
  -webkit-font-smoothing: antialiased;
}
.duo-tooltip[data-variant="rich"] { width: 288px; max-width: calc(100vw - 16px); }
.duo-tooltip__band {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  box-sizing: border-box;
  min-height: calc(6px + var(--duo-overlap));
  padding: 0 12px var(--duo-overlap);
  border: 1px solid var(--duo-border);
  border-bottom: 0;
  border-radius: var(--duo-radius) var(--duo-radius) 0 0;
  background: var(--duo-band);
}
.duo-tooltip[data-variant="rich"] .duo-tooltip__band { padding-top: 8px; padding-bottom: calc(8px + var(--duo-overlap)); }
.duo-tooltip[data-variant="compact"] .duo-tooltip__band:has(.duo-tooltip__aside) { padding-top: 4px; padding-bottom: calc(4px + var(--duo-overlap)); justify-content: flex-end; }
.duo-tooltip__title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--cursor-text-primary); font-size: 12px; line-height: 16px; font-weight: var(--cursor-font-weight-semibold, 590); }
.duo-tooltip__aside { flex-shrink: 0; color: var(--cursor-text-tertiary); font-size: 11px; line-height: 14px; font-variant-numeric: tabular-nums; }
.duo-tooltip__card {
  position: relative;
  box-sizing: border-box;
  margin-top: calc(-1 * var(--duo-overlap));
  padding: 10px 12px;
  border: 1px solid var(--duo-border);
  border-radius: var(--duo-radius);
  background: var(--duo-card);
  -webkit-backdrop-filter: var(--glass-blur, blur(8px));
  backdrop-filter: var(--glass-blur, blur(8px));
  box-shadow: var(--cursor-box-shadow-md, 0 8px 24px -4px rgb(0 0 0 / .2));
  color: var(--cursor-text-secondary);
  font-size: 12px;
  line-height: 16px;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.duo-tooltip[data-variant="compact"] .duo-tooltip__card { padding: 6px 10px; color: var(--cursor-text-primary); white-space: nowrap; }
.duo-tooltip[data-variant="compact"] .duo-tooltip__card { white-space: normal; }
/* Entry: 150ms ease-out, 4px toward the anchor (Notra translate-y-1). */
.ui-menu__tooltip:has(> .duo-tooltip) { padding: 0; border: 0; border-radius: var(--duo-radius); background: transparent; box-shadow: none; max-width: none; }
[data-sand-presence="open"]:has(> .duo-tooltip) { transition: opacity 150ms ease-out, transform 150ms ease-out; transform: translateY(0); }
[data-sand-presence="closed"]:has(> .duo-tooltip) { transform: translateY(0); }
@starting-style {
  [data-sand-presence="open"][data-side="top"]:has(> .duo-tooltip) { transform: translateY(4px); }
  [data-sand-presence="open"][data-side="bottom"]:has(> .duo-tooltip) { transform: translateY(-4px); }
  [data-sand-presence="open"][data-side="left"]:has(> .duo-tooltip) { transform: translateX(4px); }
  [data-sand-presence="open"][data-side="right"]:has(> .duo-tooltip) { transform: translateX(-4px); }
}
html[data-praxa-reduce-motion="on"] [data-sand-presence]:has(> .duo-tooltip) { transition: none; transform: none; }
@media (prefers-reduced-motion: reduce) { html:not([data-praxa-reduce-motion="off"]) [data-sand-presence]:has(> .duo-tooltip) { transition: none; transform: none; } }
html:is([data-reduced-transparency="true"], [data-high-contrast="true"]) .duo-tooltip__card { background: var(--cursor-bg-elevated); -webkit-backdrop-filter: none; backdrop-filter: none; }
```

- [ ] **Step 5: Route `SandTooltip` through the surface**

In `sand-floating-primitives.tsx`, add the import and extend the props/render (replace the existing `SandTooltipProps` interface fields `children`/`content` block and the final `return` of `SandTooltip`):

```tsx
import { DuotoneTooltipSurface, resolveDuotoneTooltipContent } from "./duotone-tooltip";
// …
export interface SandTooltipProps {
  readonly children: ReactElement;
  /** Legacy: a label (compact) or long text (card under the trigger's name). */
  readonly content?: ReactNode;
  readonly title?: ReactNode;
  readonly aside?: ReactNode;
  readonly description?: ReactNode;
  // existing placement/offset/openDelay/closeDelay/disabled/defaultOpen/open/ariaLabel/width/minWidth/maxWidth/sameAxisOnly/onOpenChange stay unchanged
}
```

and in the component body, before `return`:

```tsx
  const accessibleName = typeof props["aria-label"] === "string" ? props["aria-label"] : typeof props.title === "string" ? props.title : undefined;
  const surface = resolveDuotoneTooltipContent({ content, title, aside, description, accessibleName });
```

then render `<FloatingSurface … className="ui-menu__tooltip" …><DuotoneTooltipSurface title={surface.title} aside={surface.aside} description={surface.description} /></FloatingSurface>` (keep `id`, `ariaLabel`, `dataComponent="tooltip-popup"`, `role="tooltip"`, `style`). The destructuring gains `title, aside, description`.

- [ ] **Step 6: Remove the old tooltip chrome**

- `sand-floating-primitives.css`: replace the `.ui-menu__tooltip { … }` block with `.ui-menu__tooltip { padding: 0; border: 0; background: transparent; box-shadow: none; pointer-events: none; }`.
- `desktop-controls.css:269`: delete the `html[data-theme] .ui-menu__tooltip { padding: 4px 8px !important; … }` line.
- `workspace.css:72`: delete the `.ui-menu__tooltip:has(.cw-navigation-tooltip) { … }` rule.
- `context-reference-chip.css:80`: delete the `.ui-menu__tooltip:has(.cw-context-tooltip)` rule (keep line 79).

- [ ] **Step 7: Run the test**

Run: `node --test tests/duotone-tooltip.test.mjs`
Expected: PASS (3 tests).

- [ ] **Step 8: Typecheck**

Run: `npm run typecheck`
Expected: no errors.

---

### Task 2: Title tooltip delegate and `SandAnchoredTooltip`

**Files:**
- Create: `frontend/src/recovered/ui/title-tooltip-delegate.tsx`
- Modify: `frontend/src/recovered/ui/sand-floating-primitives.tsx` (export `SandAnchoredTooltip`)
- Modify: `frontend/src/production/ProductionRenderer.tsx:5142` (mount)
- Modify: `frontend/src/production/codex-workspace/WorkspaceNavigation.tsx:35`
- Modify: `frontend/src/recovered/features/conversation/workspace/message-markdown-renderer.tsx:27`
- Modify: `frontend/src/recovered/features/conversation/workspace/context-reference-chip.tsx:256`
- Modify: `frontend/src/recovered/features/permissions/approval-decisions.tsx:268`
- Test: `tests/duotone-tooltip.test.mjs` (append)

**Interfaces:**
- Consumes: `DuotoneTooltipSurface`, `resolveDuotoneTooltipContent` (Task 1).
- Produces: `SandAnchoredTooltip({ anchor: HTMLElement | null; open: boolean; placement?: SandFloatingPlacement; offset?: number; title; aside?; description? })` — a controlled tooltip surface positioned against a DOM anchor the caller owns.
- Produces: `readTitleTooltip(element: HTMLElement): { title: string; aside?: string; description?: string } | null` and `formatKeyShortcuts(value: string, platform: string): string`.
- Produces: `TitleTooltipDelegate({ openDelay?: number }): ReactNode`.

- [ ] **Step 1: Append failing tests**

Append to `tests/duotone-tooltip.test.mjs` (add `TitleTooltipDelegate`, `readTitleTooltip`, `formatKeyShortcuts` exports to the fixture `import … from "./frontend/src/recovered/ui/title-tooltip-delegate.tsx"` and a `mountDelegate(children)` helper that renders `createElement("div", null, createElement(TitleTooltipDelegate, { openDelay: 0 }), children)`):

```js
test("keyboard shortcut attributes become a glyph aside on macOS", () => {
  assert.equal(formatKeyShortcuts("Meta+Shift+B", "darwin"), "⌘⇧B");
  assert.equal(formatKeyShortcuts("Control+Alt+Delete", "darwin"), "⌃⌥⌦");
  assert.equal(formatKeyShortcuts("Control+K", "win32"), "Ctrl+K");
});

test("a native title becomes a duotone tooltip, keeps its accessible name and closes when the element goes away", async t => {
  const view = await mountDelegate(createElement("div", null,
    createElement("button", { type: "button", title: "Reply", "data-id": "reply" }, createElement("svg")),
    createElement("time", { title: "Read by A: 10:42\nRead by B: 10:44", "data-id": "receipt" }, "Read 10:44")));
  t.after(() => view.unmount());
  const reply = view.container.querySelector('[data-id="reply"]');
  await act(async () => { reply.dispatchEvent(new window.PointerEvent("pointerover", { bubbles: true })); });
  assert.equal(reply.getAttribute("title"), null, "the native tooltip is suppressed");
  assert.equal(reply.getAttribute("aria-label"), "Reply", "an icon-only control keeps its name");
  let popup = document.querySelector('[data-component="tooltip-popup"]');
  assert.equal(popup.querySelector(".duo-tooltip").dataset.variant, "compact");
  assert.equal(popup.querySelector(".duo-tooltip__card").textContent, "Reply");
  assert.equal(reply.getAttribute("aria-describedby"), popup.id);
  await act(async () => { reply.dispatchEvent(new window.PointerEvent("pointerout", { bubbles: true })); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 150)); });
  assert.equal(document.querySelector('[data-component="tooltip-popup"][data-sand-presence="open"]'), null);
  const receipt = view.container.querySelector('[data-id="receipt"]');
  await act(async () => { receipt.dispatchEvent(new window.FocusEvent("focusin", { bubbles: true })); });
  popup = document.querySelector('[data-component="tooltip-popup"]');
  assert.equal(popup.querySelector(".duo-tooltip").dataset.variant, "rich");
  assert.equal(popup.querySelector(".duo-tooltip__title").textContent, "Read 10:44");
  assert.match(popup.querySelector(".duo-tooltip__card").textContent, /Read by A: 10:42\nRead by B: 10:44/);
  await act(async () => { receipt.remove(); await new Promise(resolve => setTimeout(resolve, 0)); });
  assert.equal(document.querySelector('[data-component="tooltip-popup"][data-sand-presence="open"]'), null, "removal closes without throwing");
});

test("explicit data attributes and React tooltips are respected", async t => {
  const view = await mountDelegate(createElement("div", null,
    createElement("button", { type: "button", title: "Branch", "aria-keyshortcuts": "Meta+Shift+B", "data-tooltip-description": "Start a new chat from this reply", "data-id": "branch" }, "Branch"),
    createElement("button", { type: "button", title: "Managed", "data-base-ui-tooltip-trigger": "", "data-id": "managed" }, "Managed")));
  t.after(() => view.unmount());
  const branch = view.container.querySelector('[data-id="branch"]');
  await act(async () => { branch.dispatchEvent(new window.PointerEvent("pointerover", { bubbles: true })); });
  const popup = document.querySelector('[data-component="tooltip-popup"]');
  assert.equal(popup.querySelector(".duo-tooltip__title").textContent, "Branch");
  assert.equal(popup.querySelector(".duo-tooltip__aside").textContent, "⌘⇧B");
  assert.equal(popup.querySelector(".duo-tooltip__card").textContent, "Start a new chat from this reply");
  const managed = view.container.querySelector('[data-id="managed"]');
  await act(async () => { managed.dispatchEvent(new window.PointerEvent("pointerover", { bubbles: true })); });
  assert.equal(managed.getAttribute("title"), "Managed", "a React-managed trigger is left alone");
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/duotone-tooltip.test.mjs`
Expected: FAIL resolving `title-tooltip-delegate.tsx`.

- [ ] **Step 3: Export `SandAnchoredTooltip`**

Add at the end of `sand-floating-primitives.tsx`:

```tsx
export interface SandAnchoredTooltipProps {
  readonly anchor: HTMLElement | null;
  readonly open: boolean;
  readonly id?: string;
  readonly placement?: SandFloatingPlacement;
  readonly offset?: number;
  readonly title: ReactNode;
  readonly aside?: ReactNode;
  readonly description?: ReactNode;
}

function AnchorBinding({ anchor }: { readonly anchor: HTMLElement | null }): null {
  const context = useFloatingContext("SandAnchoredTooltip");
  useLayoutEffect(() => { context.setAnchor(anchor); }, [anchor, context]);
  return null;
}

/** A tooltip for an anchor the caller already owns (native `title` delegation). */
export function SandAnchoredTooltip({ anchor, open, id, placement = "top", offset = 4, title, aside, description }: SandAnchoredTooltipProps): ReactNode {
  return <FloatingRoot open={open && anchor != null} placement={placement} offset={offset} closeOnOutsidePress={false} closeOnEscape={false} returnFocus={false}>
    <AnchorBinding anchor={anchor} />
    <FloatingSurface id={id} className="ui-menu__tooltip" dataComponent="tooltip-popup" role="tooltip">
      <DuotoneTooltipSurface title={title} aside={aside} description={description} />
    </FloatingSurface>
  </FloatingRoot>;
}
```

- [ ] **Step 4: Write the delegate**

Create `frontend/src/recovered/ui/title-tooltip-delegate.tsx`:

```tsx
import { useEffect, useId, useState, type ReactNode } from "react";
import { DUOTONE_COMPACT_LIMIT } from "./duotone-tooltip";
import { SandAnchoredTooltip } from "./sand-floating-primitives";

const TITLE_ATTRIBUTE = "data-tooltip-title";
const SELECTOR = `[title], [${TITLE_ATTRIBUTE}]`;
const SKIP_SELECTOR = '[data-base-ui-tooltip-trigger], [data-tooltip="off"], iframe, [hidden], [inert]';
const MAC_GLYPHS: Record<string, string> = { meta: "⌘", cmd: "⌘", command: "⌘", shift: "⇧", alt: "⌥", option: "⌥", control: "⌃", ctrl: "⌃", enter: "↩", return: "↩", escape: "⎋", esc: "⎋", backspace: "⌫", delete: "⌦", tab: "⇥", arrowup: "↑", arrowdown: "↓", arrowleft: "←", arrowright: "→", space: "␣" };
const OTHER_LABELS: Record<string, string> = { meta: "Win", cmd: "Ctrl", command: "Ctrl", control: "Ctrl", ctrl: "Ctrl", alt: "Alt", shift: "Shift", enter: "Enter", escape: "Esc", esc: "Esc", backspace: "Backspace", delete: "Del", tab: "Tab" };

/** `aria-keyshortcuts` ("Meta+Shift+B Control+K") rendered the way the platform prints it. */
export function formatKeyShortcuts(value: string, platform: string): string {
  return value.trim().split(/\s+/u).map(combo => combo.split("+").map(part => {
    const key = part.trim().toLowerCase();
    if (platform === "darwin") return MAC_GLYPHS[key] ?? (part.length === 1 ? part.toUpperCase() : part);
    return OTHER_LABELS[key] ?? (part.length === 1 ? part.toUpperCase() : part);
  }).join(platform === "darwin" ? "" : "+")).join(" ");
}

export interface TitleTooltipContent { readonly title: string; readonly aside?: string; readonly description?: string }

function accessibleName(element: HTMLElement): string {
  const label = element.getAttribute("aria-label")?.trim();
  if (label) return label;
  const text = element.textContent?.replace(/\s+/gu, " ").trim() ?? "";
  return text.length > 80 ? `${text.slice(0, 79).trimEnd()}…` : text;
}

/** Move a native title aside (suppressing the browser tooltip) and describe the element. */
export function readTitleTooltip(element: HTMLElement, platform = navigator.platform.startsWith("Mac") ? "darwin" : "other"): TitleTooltipContent | null {
  if (element.matches(SKIP_SELECTOR) || element.closest(SKIP_SELECTOR) != null) return null;
  const native = element.getAttribute("title");
  if (native != null) {
    element.removeAttribute("title");
    element.setAttribute(TITLE_ATTRIBUTE, native);
    if (!element.hasAttribute("aria-label") && (element.textContent ?? "").trim().length === 0) element.setAttribute("aria-label", native);
  }
  const stored = element.getAttribute(TITLE_ATTRIBUTE)?.trim();
  if (!stored) return null;
  const shortcuts = element.getAttribute("aria-keyshortcuts")?.trim();
  const aside = element.getAttribute("data-tooltip-aside")?.trim() || (shortcuts ? formatKeyShortcuts(shortcuts, platform) : undefined);
  const explicit = element.getAttribute("data-tooltip-description")?.trim();
  if (explicit) return { title: stored, ...(aside ? { aside } : {}), description: explicit };
  if (stored.length <= DUOTONE_COMPACT_LIMIT && !/[\r\n]/u.test(stored)) return { title: stored, ...(aside ? { aside } : {}) };
  return { title: accessibleName(element) || stored.split(/\r?\n/u, 1)[0]!, ...(aside ? { aside } : {}), description: stored };
}

interface ActiveTooltip { readonly element: HTMLElement; readonly content: TitleTooltipContent }

/** One document-level owner turns every native `title` into the duotone tooltip. */
export function TitleTooltipDelegate({ openDelay = 200 }: { readonly openDelay?: number }): ReactNode {
  const id = useId();
  const [active, setActive] = useState<ActiveTooltip | null>(null);
  useEffect(() => {
    if (typeof document === "undefined") return;
    let pending: { element: HTMLElement; timer: number } | null = null;
    let current: HTMLElement | null = null;
    const cancel = () => { if (pending != null) window.clearTimeout(pending.timer); pending = null; };
    const close = () => { cancel(); current = null; setActive(null); };
    const open = (element: HTMLElement) => {
      const content = readTitleTooltip(element);
      if (content == null || !element.isConnected) return;
      current = element;
      element.setAttribute("aria-describedby", [element.getAttribute("aria-describedby"), id].filter(Boolean).join(" "));
      setActive({ element, content });
    };
    const target = (event: Event): HTMLElement | null => event.target instanceof Element ? event.target.closest<HTMLElement>(SELECTOR) : null;
    const onPointerOver = (event: Event) => {
      const element = target(event);
      if (element == null || element === current || element === pending?.element) return;
      cancel();
      if (current != null) close();
      pending = { element, timer: window.setTimeout(() => { pending = null; open(element); }, openDelay) };
    };
    const onPointerOut = (event: Event) => {
      const related = (event as PointerEvent).relatedTarget;
      const element = target(event);
      if (element == null) return;
      if (related instanceof Node && element.contains(related)) return;
      if (pending?.element === element) cancel();
      if (current === element) close();
    };
    const onFocusIn = (event: Event) => {
      const element = target(event);
      if (element == null) return;
      let visible = true;
      try { visible = element.matches(":focus-visible"); } catch { /* older engines */ }
      if (!visible) return;
      cancel();
      open(element);
    };
    const onFocusOut = (event: Event) => { const element = target(event); if (element != null && current === element) close(); };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    const onInteract = () => close();
    const observer = new MutationObserver(() => { if (current != null && !current.isConnected) close(); });
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("pointerover", onPointerOver, true);
    document.addEventListener("pointerout", onPointerOut, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onInteract, true);
    document.addEventListener("scroll", onInteract, true);
    window.addEventListener("blur", onInteract);
    return () => {
      cancel(); observer.disconnect();
      document.removeEventListener("pointerover", onPointerOver, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onInteract, true);
      document.removeEventListener("scroll", onInteract, true);
      window.removeEventListener("blur", onInteract);
    };
  }, [id, openDelay]);
  useEffect(() => () => { active?.element.removeAttribute("aria-describedby"); }, [active]);
  if (active == null) return null;
  return <SandAnchoredTooltip anchor={active.element} open id={id} title={active.content.title} aside={active.content.aside} description={active.content.description} />;
}
```

Note: `aria-describedby` restoration — when `active` changes, the effect cleanup removes the attribute on the previous element only if it equals our id; implement as `const previous = active.element.getAttribute("aria-describedby"); … cleanup: element.setAttribute("aria-describedby", (element.getAttribute("aria-describedby") ?? "").split(" ").filter(token => token && token !== id).join(" ") || "")` and remove the attribute when empty.

- [ ] **Step 5: Mount the delegate and update the four React sites**

- `ProductionRenderer.tsx`: import `TitleTooltipDelegate` from `"../recovered/ui/title-tooltip-delegate"` and render `<TitleTooltipDelegate />` as the first child inside the `.sand-shell.cw-shell` div.
- `WorkspaceNavigation.tsx:35`: `content={<span className="cw-navigation-tooltip">{label}</span>}` → `title={label}`.
- `message-markdown-renderer.tsx:27`: `content={<span className="cw-context-tooltip">{href}</span>}` → `title={linkLabel} description={href}` where `linkLabel` is the link's text (`messageMarkdownInlineText(node.children)` passed as a new `label` prop from `defaultLink`).
- `context-reference-chip.tsx:256`: `content={<span className="cw-context-tooltip">{tooltip}</span>}` → `content={tooltip}` (string; the surface decides compact vs rich).
- `approval-decisions.tsx:268`: `<SandTooltip content={control.description}>` → `<SandTooltip title={control.label} description={control.description}>` (use the existing control label variable in that scope).

- [ ] **Step 6: Run tests + typecheck**

Run: `node --test tests/duotone-tooltip.test.mjs && npm run typecheck`
Expected: PASS (6 tests), no type errors.

---

### Task 3: Web-search rows and Codex source chips

**Files:**
- Modify: `source/shared/inference-response-metadata.ts:92-94` (capture `action.query`)
- Create: `frontend/src/recovered/features/conversation/workspace/transcript-web-search.tsx`
- Modify: `frontend/src/recovered/features/conversation/workspace/response-sources.tsx` (pills only; activities move out)
- Modify: `frontend/src/recovered/features/conversation/workspace/response-sources.css` (Codex pill metrics)
- Modify: `frontend/src/recovered/features/conversation/workspace/transcript.tsx:511-553` (`AssistantMessageContent` renders activity rows above the prose)
- Test: `tests/codex-thread-presentation.test.mjs` (new) and `tests/inference-response-metadata.test.mjs` (append)

**Interfaces:**
- Consumes: `ResponseActivity { id; type; status; label? }`, `AgentActivityLabel`, `CodexIcon`.
- Produces: `responseActivityRows(metadata?: InferenceResponseMetadata): readonly { id: string; kind: "web" | "documents" | "tools" | "connector"; state: "active" | "completed" | "failed"; detail?: string }[]`.
- Produces: `TranscriptWebSearchRow({ row }): ReactNode` rendering `div.sand-activity-row[data-kind][data-state]`.

- [ ] **Step 1: Write failing tests**

Append to `tests/inference-response-metadata.test.mjs` (follow its existing import style; it already imports `extractInferenceResponseMetadata`):

```js
test("web search activities keep their query as a public label", () => {
  const metadata = extractInferenceResponseMetadata([
    { id: "ws_1", type: "web_search_call", status: "completed", action: { type: "search", query: "praxa desktop minimap" } },
    { id: "ws_2", type: "web_search_call", status: "failed" },
  ]);
  assert.deepEqual(metadata.activities, [
    { id: "ws_1", type: "web_search_call", status: "completed", label: "praxa desktop minimap" },
    { id: "ws_2", type: "web_search_call", status: "failed" },
  ]);
});
```

Create `tests/codex-thread-presentation.test.mjs` with the same esbuild/happy-dom harness as `tests/duotone-tooltip.test.mjs`, a fixture exporting `renderAssistant(props)` (`renderToStaticMarkup(createElement(AssistantMessageContent, props))`), `responseActivityRows`, and `renderTranscript(entries, props)` (`renderToStaticMarkup(createElement(ConversationTranscript, { conversationKey: "codex", entries, ...props }))`), then:

```js
test("web search metadata renders Codex activity rows above the answer and pills below it", () => {
  const metadata = { sources: [{ id: "url:https://example.com/docs/a", type: "url", title: "Example docs", url: "https://example.com/docs/a" }], citations: [],
    activities: [{ id: "ws_1", type: "web_search_call", status: "completed", label: "praxa minimap" }, { id: "ws_2", type: "web_search_call", status: "in_progress" }, { id: "fs_1", type: "file_search_call", status: "failed" }] };
  assert.deepEqual(responseActivityRows(metadata), [
    { id: "ws_1", kind: "web", state: "completed", detail: "praxa minimap" },
    { id: "ws_2", kind: "web", state: "active" },
    { id: "fs_1", kind: "documents", state: "failed" },
  ]);
  const markup = renderAssistant({ text: "Answer", responseMetadata: metadata });
  assert.ok(markup.indexOf('data-kind="web"') < markup.indexOf("Answer"), "activity rows precede the prose");
  assert.match(markup, /sand-activity-row[^>]*data-kind="web"[^>]*data-state="completed"[^>]*>.*Searched the web.*for praxa minimap/s);
  assert.match(markup, /data-state="active"[^>]*>.*Searching the web/s);
  assert.match(markup, /data-kind="documents"[^>]*data-state="failed"[^>]*>.*Document search failed/s);
  assert.match(markup, /sand-source-pill[^>]*href="https:\/\/example.com\/docs\/a"[^>]*>.*sand-source-pill__favicon.*example\.com/s);
  assert.doesNotMatch(markup, /sand-response-sources__activity|Sources<\/span>/);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/inference-response-metadata.test.mjs tests/codex-thread-presentation.test.mjs`
Expected: FAIL (`label` missing; module not found).

- [ ] **Step 3: Capture the query**

In `source/shared/inference-response-metadata.ts` replace the activity push with:

```ts
      const action = record(item.action);
      const label = item.type === "web_search_call" ? string(action?.query, 512) : undefined;
      activities.push({ id: outputItemId, type: item.type, status: string(item.status, 128) ?? "completed", ...(label == null ? {} : { label }) });
```

(`normalizeInferenceResponseMetadata` already keeps `label` — verify its activity normalizer copies `label`; if it drops it, add `...(string(activity.label, 512) == null ? {} : { label: string(activity.label, 512) })`.)

- [ ] **Step 4: Write the row component**

Create `transcript-web-search.tsx`:

```tsx
import type { ReactNode } from "react";
import { normalizeInferenceResponseMetadata, type InferenceResponseMetadata } from "../../../../../../source/shared/inference-response-metadata";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import { AgentActivityLabel } from "./agent-activity-label";

export type ResponseActivityKind = "web" | "documents" | "tools" | "connector";
export type ResponseActivityState = "active" | "completed" | "failed";
export interface ResponseActivityRow { readonly id: string; readonly kind: ResponseActivityKind; readonly state: ResponseActivityState; readonly detail?: string }

const KINDS: Record<string, ResponseActivityKind> = { web_search_call: "web", file_search_call: "documents", tool_search_call: "tools", mcp_call: "connector" };
const FAILED = new Set(["failed", "error", "cancelled", "canceled", "incomplete"]);
// Codex `codex.webSearch.summary.*` phrases; documents/tools/connectors follow the same shape.
const LABELS: Record<ResponseActivityKind, { active: string; completed: string; failed: string }> = {
  web: { active: "Searching the web", completed: "Searched the web", failed: "Web search failed" },
  documents: { active: "Searching documents", completed: "Searched documents", failed: "Document search failed" },
  tools: { active: "Finding tools", completed: "Found tools", failed: "Tool search failed" },
  connector: { active: "Using a connected tool", completed: "Used a connected tool", failed: "Connected tool failed" },
};

export function responseActivityRows(metadata?: InferenceResponseMetadata): readonly ResponseActivityRow[] {
  return (normalizeInferenceResponseMetadata(metadata)?.activities ?? []).flatMap(activity => {
    const kind = KINDS[activity.type];
    if (kind == null) return [];
    const state: ResponseActivityState = FAILED.has(activity.status) ? "failed" : activity.status === "completed" ? "completed" : "active";
    const detail = activity.label?.trim();
    return [{ id: activity.id, kind, state, ...(detail ? { detail } : {}) }];
  });
}

/** Codex `UD`: globe + "Searched the web" + " for {query}", shimmering while active. */
export function TranscriptWebSearchRow({ row }: { readonly row: ResponseActivityRow }): ReactNode {
  const labels = LABELS[row.kind];
  const label = labels[row.state];
  return <div className="sand-activity-row" data-kind={row.kind} data-state={row.state} role="listitem">
    <span aria-hidden="true" className="sand-activity-row__icon"><CodexIcon name={row.kind === "web" ? "globe" : row.kind === "documents" ? "search" : row.kind === "tools" ? "list-circle" : "plugins"} size={16} /></span>
    <AgentActivityLabel active={row.state === "active"} className="sand-activity-row__summary">
      <span className="sand-activity-row__label">{label}</span>
      {row.detail && row.state !== "failed" ? <> <span className="sand-activity-row__detail">for {row.detail}</span></> : null}
    </AgentActivityLabel>
  </div>;
}
```

- [ ] **Step 5: Rewrite `ResponseSources` as pills and move activities**

Replace the body of `response-sources.tsx` so it renders only sources:

```tsx
export function ResponseSources({ metadata }: { metadata?: InferenceResponseMetadata }) {
  const openFileCitation = useContext(FileCitationActionContext);
  const sources = responseSourcesForDisplay(metadata);
  if (sources.length === 0) return null;
  return <div aria-label="Response sources" className="sand-response-sources" role="list">
    {sources.map(source => {
      const quote = metadata?.citations.find(citation => citation.sourceId === source.id && citation.quote)?.quote;
      const hostname = source.url == null ? null : new URL(source.url).hostname.replace(/^www\./u, "");
      const favicon = <span aria-hidden="true" className="sand-source-pill__favicon"><CodexIcon name="globe" size={16} /></span>;
      const shared = { className: "sand-source-pill", "data-tooltip-description": quote ?? source.url ?? undefined, role: "listitem" } as const;
      if (source.url != null) return <a key={source.id} {...shared} href={source.url} rel="noopener noreferrer" target="_blank" title={source.title}>{favicon}<span className="sand-source-pill__label">{hostname}</span></a>;
      if (source.type === "file" && source.fileId != null && openFileCitation != null) return <button key={source.id} {...shared} onClick={() => openFileCitation(source.fileId!)} title={source.title} type="button">{favicon}<span className="sand-source-pill__label">{source.filename ?? source.title}</span></button>;
      return <span key={source.id} {...shared} aria-label={`${source.title}. Source unavailable.`} data-unavailable="" title={source.title}>{favicon}<span className="sand-source-pill__label">{source.title}</span></span>;
    })}
  </div>;
}
```

Replace `response-sources.css` entirely:

```css
/* Codex `_SourcesContainer_`/`_SourceItem_`/`_FaviconBox_` (app-shared css). */
.sand-response-sources { display: flex; flex-wrap: wrap; gap: 4px; min-width: 0; padding-top: 8px; }
.sand-source-pill {
  display: flex; align-items: center; gap: 4px; box-sizing: border-box; height: 25px; max-width: 100%; padding: 0 8px; margin: 0; border: 0;
  border-radius: var(--cursor-radius-full, 9999px); background: var(--cursor-bg-quinary); color: var(--cursor-text-secondary);
  font: 400 12px/16px var(--cursor-font-family-sans); letter-spacing: 0; text-decoration: none; cursor: pointer;
  transition: background-color .15s ease, color .15s ease;
}
.sand-source-pill[data-unavailable] { cursor: default; opacity: .7; }
.sand-source-pill:is(:hover, :focus-visible):not([data-unavailable]) { background: var(--cursor-bg-tertiary); color: var(--cursor-text-primary); }
.sand-source-pill:focus-visible { outline: 2px solid var(--cursor-stroke-focused); outline-offset: 1px; }
.sand-source-pill__favicon { display: inline-flex; flex: 0 0 16px; width: 16px; height: 16px; align-items: center; justify-content: center; overflow: hidden; border-radius: 100%; color: var(--cursor-icon-tertiary); }
.sand-source-pill__favicon > svg { width: 12px; height: 12px; }
.sand-source-pill__label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* Codex `UD` web-search row and `Tp` icon/summary row. */
.sand-activity-row { display: flex; align-items: center; gap: 6px; min-width: 0; color: color-mix(in srgb, var(--cursor-text-primary) 40%, transparent); font: 400 var(--codex-chat-font-size, 14px)/20px var(--cursor-font-family-sans); }
.sand-activity-row__icon { display: inline-flex; flex: 0 0 16px; width: 16px; height: 16px; color: color-mix(in srgb, var(--cursor-text-primary) 60%, transparent); }
.sand-activity-row__summary { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; --loading-shimmer-base: color-mix(in srgb, var(--cursor-text-primary) 40%, transparent); --loading-shimmer-highlight: var(--cursor-text-primary); }
.sand-activity-row__label { color: color-mix(in srgb, var(--cursor-text-tertiary) 90%, transparent); }
.sand-activity-row__detail { color: color-mix(in srgb, var(--cursor-text-primary) 40%, transparent); }
.sand-activity-row[data-state="failed"] { color: var(--cursor-text-red-primary, var(--cursor-danger)); }
.sand-activity-row[data-state="failed"] .sand-activity-row__label { color: inherit; }
@media (hover: hover) and (pointer: fine) {
  .sand-activity-row:hover :is(.sand-activity-row__label, .sand-activity-row__detail) { color: var(--cursor-text-primary); }
}
.sand-activity-rows { display: flex; flex-direction: column; gap: var(--codex-grouped-item-gap, 4px); min-width: 0; }
```

- [ ] **Step 6: Render rows above the prose**

In `transcript.tsx` `AssistantMessageContent`, import `{ responseActivityRows, TranscriptWebSearchRow }` and compute `const activityRows = useMemo(() => responseActivityRows(responseMetadata), [responseMetadata]);`. Render, as the first child inside `div.sand-assistant-message-parts`:

```tsx
    {activityRows.length === 0 ? null : <div aria-label="Response activity" className="sand-activity-rows" role="list">{activityRows.map(row => <TranscriptWebSearchRow key={row.id} row={row} />)}</div>}
```

- [ ] **Step 7: Run tests**

Run: `node --test tests/inference-response-metadata.test.mjs tests/codex-thread-presentation.test.mjs tests/user-message-content.test.mjs tests/chat-export.test.mjs tests/message-copy-actions.test.mjs`
Expected: PASS. (`chat-export`/`message-copy-actions` guard `responseTextWithSources`, which is unchanged.)

---

### Task 4: Codex thinking row and streaming placeholder

**Files:**
- Modify: `frontend/src/recovered/features/conversation/workspace/transcript.tsx:358-364` (`StreamingMessage`), `:551` (streaming footer), `:610-638` (`TranscriptThinkingRow`), `:1058` (working indicator)
- Modify: `frontend/src/recovered/features/conversation/workspace/transcript-thinking-content.css`
- Modify: `frontend/src/recovered/features/conversation/workspace/activity-disclosure.css`
- Modify: `tests/user-message-content.test.mjs:154-163` (fixture) and `:600-680` (orb lifecycle test)
- Test: `tests/codex-thread-presentation.test.mjs` (append)

**Interfaces:**
- Consumes: `ActivityDisclosureHeader/Body`, `AgentActivityLabel`, `thinkingBodyText`, `activityDuration`.
- Produces: `TranscriptThinkingRow` markup `div.sand-outline-item.sand-thinking-row[data-kind="thinking"][data-status]` with `.sand-thinking-row__label` (no orb); `StreamingMessage` renders `p.sand-message-typing` with the shimmer label "Thinking".

- [ ] **Step 1: Append failing tests**

```js
test("the thinking row is Codex's shimmer label and chevron, with no orb or icon", () => {
  const active = renderTranscript([{ kind: "message", id: "u", role: "user", author: "You", text: "Go", timestampMs: 1 },
    { kind: "thinking", id: "r", text: "**Planning**\n\nLooking at files.", isStreaming: true, timestampMs: 2 }], { isAgentRunning: true });
  assert.match(active, /sand-thinking-row[^>]*data-status="pending"/);
  assert.match(active, /sand-thinking-row__label[^>]*>Thinking</);
  assert.doesNotMatch(active, /praxa-thinking-orb|<canvas|sand-outline-item__icon/);
  assert.match(active, /sand-thinking-row__viewport[^>]*data-streaming="true"/);
  const settled = renderTranscript([{ kind: "message", id: "u", role: "user", author: "You", text: "Go", timestampMs: 1 },
    { kind: "thinking", id: "r", text: "**Planning**\n\nLooked at files.", isStreaming: false, durationMs: 12_000, timestampMs: 2 }]);
  assert.match(settled, /sand-thinking-row__label[^>]*>Thought for 12s</);
  assert.match(settled, /sand-activity-disclosure__chevron/);
});

test("an empty streaming answer shows the 36px Thinking slot and a streaming answer shows no trailing orb", () => {
  const empty = renderAssistant({ text: "", isStreaming: true });
  assert.match(empty, /sand-message-typing[^>]*>.*Thinking/s);
  assert.doesNotMatch(empty, /<canvas|Responding…/);
  const streaming = renderAssistant({ text: "Hello", isStreaming: true });
  assert.doesNotMatch(streaming, /sand-response-streaming|<canvas/);
  assert.match(streaming, /sand-response-announcement[^>]*>Response is streaming/);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/codex-thread-presentation.test.mjs`
Expected: FAIL (`Thinking` label markup, orb/canvas present).

- [ ] **Step 3: Rewrite `TranscriptThinkingRow`**

Replace the component (keep its signature) with:

```tsx
export const TranscriptThinkingRow = memo(function TranscriptThinkingRow({ entry, expanded, onToggle, isActive = false, isPaused = false }: { entry: TranscriptThinking; expanded: boolean; onToggle: (id: string, trigger?: HTMLButtonElement) => void; isActive?: boolean; isPaused?: boolean }) {
  const { detailsId, toggleRef, detailsRef } = useActivityDisclosure("sand-conversation-thinking-detail");
  const body = useMemo(() => thinkingBodyText(entry.text, isActive), [entry.text, isActive]);
  const hasContent = body.trim().length > 0;
  const hasDetails = !isActive && hasContent;
  const showBody = hasContent && (isActive ? !isPaused : expanded);
  const animating = isActive && !isPaused;
  const duration = activityDuration(entry.durationMs);
  // Codex reasoningItem.thinking / thoughtWithElapsed / thought.
  const label = isActive ? "Thinking" : duration == null ? "Thought" : `Thought for ${duration}`;
  return (
    <div className="sand-outline-item sand-thinking-row" data-kind="thinking" data-paused={isActive && isPaused || undefined} data-status={isActive ? "pending" : "completed"} role="listitem">
      <ActivityDisclosureHeader className="sand-outline-item__row" detailsId={detailsId} expanded={expanded} hasDetails={hasDetails} label={`${label}, ${expanded ? "hide" : "show"} reasoning summary`} onToggle={trigger => onToggle(entry.id, trigger)} toggleRef={toggleRef}>
        <AgentActivityLabel active={animating} className="sand-outline-item__label sand-thinking-row__label" data-thinking={isActive || undefined}>{label}</AgentActivityLabel>
      </ActivityDisclosureHeader>
      {hasContent ? <ActivityDisclosureBody detailsId={detailsId} detailsRef={detailsRef} retainWhenHidden={false} visible={showBody}><div className="sand-thinking-row__viewport" data-streaming={isActive || undefined} aria-label="Reasoning summary" tabIndex={0}><div className="sand-thinking-row__content sand-outline-item__thinking-text"><AssistantMessageContent text={body} isStreaming={isActive} showStreamingIndicator={false} /></div></div></ActivityDisclosureBody> : null}
    </div>
  );
});
```

Remove the now-unused `orbVisible`/`orbLeaving` state, `MAIN_CHAT_ORB_SLOT_STYLE` usage in this row, and the `PraxaThinkingOrb`/`DARK_THINKING_EXIT_MS` import if nothing else in the file uses them after Step 4.

- [ ] **Step 4: Codex placeholder and streaming footer**

Replace `StreamingMessage`:

```tsx
function StreamingMessage({ state = "responding" }: { state?: "responding" | "reconnecting" | "unavailable" }) {
  const paused = state !== "responding", unavailable = state === "unavailable";
  // Codex `ls`: a 36px slot holding the shimmer "Thinking" status until text arrives.
  return <p aria-label={unavailable ? "Chat updates unavailable" : paused ? "Reconnecting" : "Thinking"} className="sand-message-content sand-message-typing" data-paused={paused || undefined} role="status">
    {paused ? <span aria-hidden="true"><CursorIcon name={unavailable ? "info" : "refresh"} size={14} /></span> : null}
    <AgentActivityLabel active={!paused} className="sand-message-typing__label">{unavailable ? "Updates unavailable" : paused ? "Reconnecting…" : "Thinking"}</AgentActivityLabel>
  </p>;
}
```

Replace the `showStreamingIndicator && isStreaming && text.length > 0 ? <span … className="sand-response-streaming" …>` footer with a visually hidden live region:

```tsx
    {showStreamingIndicator && isStreaming && text.length > 0 ? <span className="sand-response-announcement" role="status">{unavailable ? "Response paused; chat updates unavailable" : paused ? "Response paused while reconnecting" : "Response is streaming"}</span> : null}
```

In the bottom working indicator (`:1058`) replace the orb branch with `<span aria-hidden="true" className="sand-working-indicator__dot" />`.

- [ ] **Step 5: Codex metrics for the row**

Replace `transcript-thinking-content.css` body rules (keep the `@property`/keyframes edge-fade block, changing `1rem` fades to Codex's `--edge-fade-distance: 1rem`) and add:

```css
/* Codex qT: label text/30 → text on hover; body text/60 with text/50 descendants; 8.75rem preview. */
.sand-thinking-row .sand-outline-item__row { gap: 4px; }
.cw-shell .sand-virtual-transcript .sand-thinking-row__label { --loading-shimmer-base: color-mix(in srgb, var(--cursor-text-primary) 30%, transparent); --loading-shimmer-highlight: var(--cursor-text-primary); color: color-mix(in srgb, var(--cursor-text-primary) 30%, transparent); font: 400 var(--codex-chat-font-size, 14px)/20px var(--cursor-font-family-sans); }
.sand-thinking-row .sand-activity-disclosure__body.sand-activity-disclosure__body { display: block; padding: 8px 0 0; }
.sand-thinking-row__viewport { max-height: 8.75rem; min-width: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; overflow-wrap: anywhere; --edge-fade-distance: 1rem; }
.sand-thinking-row__viewport[data-streaming] { display: flex; flex-direction: column-reverse; }
.sand-thinking-row__content { display: flex; flex: 0 0 auto; flex-direction: column; gap: 4px; min-width: 0; padding-bottom: 4px; }
.cw-shell .sand-virtual-transcript .sand-thinking-row .sand-outline-item__thinking-text .sand-message-prose { --conversation-block-gap: 4px; --conversation-list-before-gap: 0px; --conversation-list-after-gap: 0px; --conversation-list-item-gap: 0px; color: color-mix(in srgb, var(--cursor-text-primary) 60%, transparent); font-size: var(--codex-chat-font-size, 14px); }
.cw-shell .sand-virtual-transcript .sand-thinking-row .sand-outline-item__thinking-text .sand-message-prose * { color: color-mix(in srgb, var(--cursor-text-primary) 50%, transparent); }
.cw-shell .sand-virtual-transcript .sand-thinking-row .sand-outline-item__thinking-text :is(h1, h2, h3) { margin-block: 8px 0 !important; font-size: var(--codex-chat-font-size, 14px); font-weight: 600; }
.cw-shell .sand-virtual-transcript .sand-thinking-row .sand-outline-item__thinking-text ul { padding-inline-start: 16px; list-style: disc; }
.cw-shell .sand-virtual-transcript .sand-thinking-row .sand-outline-item__thinking-text li { margin: 0; }
```

In `activity-disclosure.css`, make the chevron Codex's `FJe`: `.sand-activity-disclosure__chevron { … color: color-mix(in srgb, var(--cursor-text-primary) 60%, transparent); opacity: 0; transition: opacity .1s ease 80ms, transform 300ms var(--cursor-easing-out-quint, cubic-bezier(.16,1,.3,1)); }` and keep the hover/expanded rules; set the chevron glyph size to 14 px (it already uses `CodexIcon chevron-right size={14}`).

Add to `dot-messages.css` (near `.sand-message-typing`): `.cw-shell .sand-virtual-transcript .sand-message-typing { height: 36px; min-height: 36px; padding: 0; gap: 0; overflow: hidden; }` and `.sand-message-typing__label { --loading-shimmer-base: color-mix(in srgb, var(--cursor-text-primary) 30%, transparent); font: 400 var(--codex-chat-font-size, 14px)/20px var(--cursor-font-family-sans); }`.

- [ ] **Step 6: Migrate the orb lifecycle test**

In `tests/user-message-content.test.mjs` fixture `mountThinkingReaders` (line 154), render the thinking row **and** two standalone orbs so the GPU/canvas lifecycle stays pinned by the orb component itself:

```js
export async function mountThinkingReaders(props) {
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  const render = next => act(async () => root.render(createElement("div", null,
    createElement(TranscriptThinkingRow, { entry: next.entry, isActive: next.isActive, isPaused: next.isPaused, expanded: false, onToggle: () => {} }),
    createElement("div", { "data-orb-host": "" }, createElement(PraxaThinkingOrb, { size: 16, scale: 1, origin: next.entry.timestampMs, paused: next.isPaused, leaving: !next.isActive })),
    next.peer ? createElement(PraxaThinkingOrb, next.peer) : null)));
  await render(props);
  return { container, render, async unmount() { await act(async () => root.unmount()); container.remove(); } };
}
```

In the test body (≈ lines 600-680) replace every `".sand-thinking-row canvas"` selector with `'[data-orb-host] canvas'`, keep the `peer` assertions, and change the final `render({ isActive: false, peer: null })` expectations to assert the host orb fades (`opacity 0.25` mid-exit) and is removed after `DARK_THINKING_EXIT_MS` **only if** the orb component itself unmounts on `leaving` — otherwise assert `surfaces.get(rowCanvas).draw.opacity === 0` at the end of the exit. Rename the test to "the thinking orb lifecycle is owned by the orb host". Update the earlier assertion `assert.doesNotMatch(view.container.textContent, /…|Responding/)` sites that expected "Responding…" to expect "Thinking" where an empty streaming assistant row is rendered (lines 353, 419).

- [ ] **Step 7: Run the affected suites**

Run: `node --test tests/codex-thread-presentation.test.mjs tests/user-message-content.test.mjs tests/subagent-side-panel.test.mjs tests/conversation-summary-panel.test.mjs && npm run typecheck`
Expected: PASS; no type errors.

---

### Task 5: Activity rows, groups, and the "Worked for" turn disclosure

**Files:**
- Create: `frontend/src/recovered/features/conversation/workspace/turn-activity-disclosure.tsx`
- Modify: `frontend/src/recovered/features/conversation/workspace/transcript.tsx` (turn projection in the render loop)
- Modify: `frontend/src/recovered/features/conversation/workspace/transcript-tool-group.tsx`
- Modify: `frontend/src/recovered/features/conversation/workspace/transcript-tool-content.css`
- Modify: `frontend/src/production/codex-workspace/dot-messages.css`
- Test: `tests/codex-thread-presentation.test.mjs` (append)

**Interfaces:**
- Consumes: `ConversationTranscriptEntry`, `transcriptTerminalOutcome`, `activityDuration`.
- Produces: `projectTurnActivity(entries, options: { isAgentRunning: boolean; terminalOutcomes: TranscriptTerminalOutcomes }): ReadonlyMap<string /* entry id */, TurnActivity>` where `TurnActivity = { turnId: string; activityIds: readonly string[]; collapsible: boolean; workedForMs: number | null; dividerAfterId: string }`.
- Produces: `TurnActivityDisclosure({ workedForMs, expanded, onToggle }): ReactNode` rendering `div.sand-turn-disclosure` + `div.sand-turn-divider`.

- [ ] **Step 1: Append failing tests**

```js
const turn = (suffix, extra = {}) => [
  { kind: "message", id: `u${suffix}`, role: "user", author: "You", text: `Prompt ${suffix}`, timestampMs: 1000 },
  { kind: "thinking", id: `r${suffix}`, text: "Plan", isStreaming: false, durationMs: 2000, timestampMs: 1500 },
  { kind: "tool-call", id: `t${suffix}`, name: "read_file", status: "done", summary: "Read a.ts", timestampMs: 3000 },
  { kind: "message", id: `a${suffix}`, role: "assistant", author: "Agent", text: `Answer ${suffix}`, timestampMs: 73_500, ...extra },
];

test("completed turns collapse their activity behind Worked for; running or failed turns stay expanded", () => {
  const completed = projectTurnActivity(turn("1"), { isAgentRunning: false, terminalOutcomes: new Map() });
  const info = completed.get("u1");
  assert.deepEqual(info, { turnId: "u1", activityIds: ["r1", "t1"], collapsible: true, workedForMs: 72_000, dividerAfterId: "t1" });
  const running = projectTurnActivity(turn("2", { isStreaming: true }), { isAgentRunning: true, terminalOutcomes: new Map() });
  assert.equal(running.get("u2").collapsible, false);
  const failed = projectTurnActivity([...turn("3").slice(0, 3), { kind: "notice", id: "n3", text: "Failed", outcome: "failed", timestampMs: 4000 }], { isAgentRunning: false, terminalOutcomes: new Map() });
  assert.equal(failed.get("u3").collapsible, false);
  const markup = renderTranscript(turn("4"));
  assert.match(markup, /sand-turn-disclosure[^>]*>.*Worked for 1m 12s/s);
  assert.match(markup, /sand-turn-divider/);
  assert.match(markup, /sand-turn-activity[^>]*data-collapsed="true"[^>]*>(?:(?!Read a\.ts).)*<\/div>/s, "collapsed activity is hidden");
  assert.ok(markup.indexOf("sand-turn-disclosure") < markup.indexOf("Answer 4"), "the divider precedes the answer");
});

test("grouped tool rows use Codex's connector column", () => {
  const markup = renderTranscript([
    { kind: "message", id: "u", role: "user", author: "You", text: "Go", timestampMs: 1 },
    { kind: "tool-call", id: "t1", name: "read_file", status: "done", summary: "Read a.ts", timestampMs: 2, nativeAgentId: "a", nativeSubmissionId: "s" },
    { kind: "tool-call", id: "t2", name: "read_file", status: "done", summary: "Read b.ts", timestampMs: 3, nativeAgentId: "a", nativeSubmissionId: "s" },
  ], { isAgentRunning: true });
  assert.match(markup, /sand-tool-group__items[^>]*>.*sand-activity-entry[^>]*data-first.*sand-activity-entry[^>]*data-last/s);
  assert.doesNotMatch(markup, /max-height/);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/codex-thread-presentation.test.mjs`
Expected: FAIL (`projectTurnActivity` not exported).

- [ ] **Step 3: Write the projection and disclosure**

Create `turn-activity-disclosure.tsx`:

```tsx
import type { ReactNode } from "react";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import type { ConversationTranscriptEntry } from "./model";
import { isHiddenTranscriptUserMessage } from "./model";
import { activityDuration, transcriptTerminalOutcome, type TranscriptTerminalOutcomes } from "./transcript-activity";

export interface TurnActivity {
  readonly turnId: string;
  readonly activityIds: readonly string[];
  readonly collapsible: boolean;
  readonly workedForMs: number | null;
  readonly dividerAfterId: string;
}

const ACTIVITY_KINDS = new Set(["thinking", "tool-call"]);

/** Codex collapses a finished turn's activity behind "Worked for"; running or failed turns stay open. */
export function projectTurnActivity(entries: readonly ConversationTranscriptEntry[], { isAgentRunning, terminalOutcomes }: { isAgentRunning: boolean; terminalOutcomes: TranscriptTerminalOutcomes }): ReadonlyMap<string, TurnActivity> {
  const turns = new Map<string, TurnActivity>();
  let turnStart = -1;
  const close = (end: number, isLast: boolean) => {
    if (turnStart < 0) return;
    const prompt = entries[turnStart]!;
    const slice = entries.slice(turnStart + 1, end);
    const activity = slice.filter(entry => ACTIVITY_KINDS.has(entry.kind));
    if (activity.length === 0) return;
    const answer = slice.findLast(entry => entry.kind === "message" && entry.role === "assistant");
    const failed = slice.some(entry => (entry.kind === "notice" && entry.outcome != null) || transcriptTerminalOutcome(entry, terminalOutcomes) != null);
    const streaming = slice.some(entry => (entry.kind === "message" && entry.isStreaming === true) || (entry.kind === "thinking" && entry.isStreaming === true) || (entry.kind === "tool-call" && (entry.status === "pending" || entry.status === "running")));
    const collapsible = answer != null && !failed && !streaming && !(isLast && isAgentRunning);
    const started = "timestampMs" in prompt ? prompt.timestampMs : 0;
    const finished = answer != null && "timestampMs" in answer ? answer.timestampMs : null;
    const workedForMs = finished != null && started > 0 && finished >= started ? finished - started : null;
    turns.set(prompt.id, { turnId: prompt.id, activityIds: activity.map(entry => entry.id), collapsible, workedForMs, dividerAfterId: activity.at(-1)!.id });
  };
  entries.forEach((entry, index) => {
    if (entry.kind === "message" && entry.role === "user" && !isHiddenTranscriptUserMessage(entry)) { close(index, false); turnStart = index; }
  });
  close(entries.length, true);
  return turns;
}

/** Codex collapsed-turn-disclosure: "Worked for {time}" ghost button + chevron, then a hairline divider. */
export function TurnActivityDisclosure({ workedForMs, expanded, controlsId, onToggle }: { readonly workedForMs: number | null; readonly expanded: boolean; readonly controlsId: string; readonly onToggle: () => void }): ReactNode {
  const duration = activityDuration(workedForMs ?? undefined);
  return <>
    <div className="sand-turn-disclosure">
      <button aria-controls={controlsId} aria-expanded={expanded} className="sand-turn-disclosure__button" onClick={onToggle} type="button">
        <span>{duration == null ? "Activity" : `Worked for ${duration}`}</span>
        <CodexIcon className="sand-turn-disclosure__chevron" name="chevron-right" size={14} />
      </button>
    </div>
    <div className="sand-turn-divider" aria-hidden="true" />
  </>;
}
```

- [ ] **Step 4: Wire it into the transcript render loop**

In `ConversationTranscript`:
- `const turnActivity = useMemo(() => projectTurnActivity(entries, { isAgentRunning: isAgentRunning && !isAgentSettled, terminalOutcomes }), [entries, isAgentRunning, isAgentSettled, terminalOutcomes]);`
- `const [expandedTurns, setExpandedTurns] = useState<ReadonlySet<string>>(() => new Set());` and a lookup `const activityTurnById = useMemo(() => { const map = new Map<string, TurnActivity>(); for (const turn of turnActivity.values()) for (const id of turn.activityIds) map.set(id, turn); return map; }, [turnActivity]);`
- Inside `renderEntry()` for `thinking` and `tool-call` entries: look up `const turn = activityTurnById.get(entry.id)`; when `turn?.collapsible && !expandedTurns.has(turn.turnId)` wrap the row in `<div className="sand-turn-activity" data-collapsed="true" hidden inert>` (and `aria-hidden`), otherwise `<div className="sand-turn-activity" id={`sand-turn-activity-${turn?.turnId ?? entry.id}`}>`. Collapsed activity rows still occupy a transcript window row; give the wrapper `data-collapsed` so `TranscriptWindowItem` measures 0 height.
- After the row whose id equals `turn.dividerAfterId` (and only when `turn.collapsible`), render `<TurnActivityDisclosure controlsId={…} expanded={expandedTurns.has(turn.turnId)} workedForMs={turn.workedForMs} onToggle={() => { followLatestRef.current = false; setExpandedTurns(current => { const next = new Set(current); if (next.has(turn.turnId)) next.delete(turn.turnId); else next.add(turn.turnId); return next; }); }} />` inside the same `TranscriptWindowItem`.
- Add `data-turn-key={turnId}` on the user `.sand-message-row` (the minimap reads it in Task 7).

- [ ] **Step 5: Connector column in tool groups**

In `transcript-tool-group.tsx` render each item as `<div className="sand-activity-entry" data-first={index === 0 || undefined} data-last={index === items.length - 1 || undefined} data-tool-entry-id={item.entry.id} key={…}><span aria-hidden="true" className="sand-activity-entry__column" /><div className="sand-activity-entry__content">{renderItem(item)}</div></div>`.

Replace the `.sand-tool-group__items` rules in `transcript-tool-content.css` with Codex `_ExpandedEntry*`:

```css
.sand-tool-group__items { display: flex; flex-direction: column; min-width: 0; padding: 8px 0 0; }
.sand-activity-entry { position: relative; display: flex; gap: 4px; padding-top: 8px; color: var(--cursor-text-secondary); font: 400 var(--codex-chat-font-size, 14px)/20px var(--cursor-font-family-sans); transition: opacity .45s cubic-bezier(.19, 1, .22, 1), transform .45s cubic-bezier(.19, 1, .22, 1); }
.sand-activity-entry[data-first] { padding-top: 8px; }
.sand-activity-entry__column { position: relative; display: flex; flex: 0 0 12px; flex-direction: column; align-items: center; width: 12px; margin-right: 8px; }
.sand-activity-entry__column::after { content: ""; position: absolute; top: 20px; bottom: -8px; left: 5.5px; width: 1px; border-radius: 2px; background: var(--cursor-stroke-secondary); transition: bottom 1.2s cubic-bezier(.19, 1, .22, 1); }
.sand-activity-entry[data-last] .sand-activity-entry__column::after { bottom: 100%; }
.sand-activity-entry__content { flex: 1; min-width: 0; }
/* The 16px glyph sits in Codex's 12px indicator slot. */
.sand-activity-entry__content .sand-outline-item__icon { margin-inline-start: -14px; }
.sand-tool-group[data-expanded="true"] > .sand-activity-disclosure .sand-activity-disclosure__chevron { transform: rotate(90deg); }
```

Delete the previous `.sand-tool-group__items` max-height/scroll rules and the `sand-tool-group-edge-fade` block.

- [ ] **Step 6: Disclosure and divider styles**

Add to `dot-messages.css`:

```css
/* Codex collapsed-turn-disclosure. */
.cw-shell .sand-turn-disclosure { display: flex; color: var(--cursor-text-secondary); font: 400 var(--codex-chat-font-size, 14px)/20px var(--cursor-font-family-sans); }
.cw-shell .sand-turn-disclosure__button { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; margin: 0; padding: 0; border: 0; border-radius: 6px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.cw-shell .sand-turn-disclosure__button:hover { color: var(--cursor-text-primary); }
.cw-shell .sand-turn-disclosure__button:focus-visible { outline: 2px solid var(--cursor-stroke-focused); outline-offset: 2px; }
.cw-shell .sand-turn-disclosure__chevron { flex: 0 0 14px; transition: transform .15s ease; }
.cw-shell .sand-turn-disclosure__button[aria-expanded="true"] .sand-turn-disclosure__chevron { transform: rotate(90deg); }
.cw-shell .sand-turn-divider { width: 100%; padding-top: 4px; border-bottom: 1px solid var(--cursor-stroke-secondary); }
.cw-shell .sand-turn-activity[data-collapsed="true"] { display: none; }
```

- [ ] **Step 7: Run tests**

Run: `node --test tests/codex-thread-presentation.test.mjs tests/user-message-content.test.mjs tests/transcript-activity.test.mjs && npm run typecheck`
Expected: PASS.

---

### Task 6: Thread and message geometry (Codex metrics, Cursor tokens)

**Files:**
- Modify: `frontend/src/production/codex-workspace/dot-messages.css` (token layer, user bubble, prose metrics, actions row)
- Modify: `frontend/src/recovered/features/conversation/workspace/conversation-surface.css` (bottom inset)
- Modify: `frontend/src/recovered/features/conversation/workspace/streaming-message-reveal.css` (500ms ease-out)
- Modify: `frontend/src/recovered/features/conversation/cards/transcript-card/message-action-ui.css`
- Test: `tests/codex-thread-presentation.test.mjs` (append a tokens-only guard)

**Interfaces:** CSS only; markup from Tasks 3-5 (`.sand-activity-row`, `.sand-turn-*`, `data-turn-key`).

- [ ] **Step 1: Append the failing guard test**

```js
import { readFile } from "node:fs/promises";
test("thread styles use Cursor tokens, never literal colours", async () => {
  const files = ["frontend/src/production/codex-workspace/dot-messages.css", "frontend/src/recovered/features/conversation/workspace/response-sources.css",
    "frontend/src/recovered/features/conversation/workspace/transcript-tool-content.css", "frontend/src/recovered/features/conversation/workspace/transcript-thinking-content.css",
    "frontend/src/recovered/ui/duotone-tooltip.css", "frontend/src/recovered/features/conversation/workspace/conversation-minimap.css"];
  for (const file of files) {
    const css = await readFile(file, "utf8").catch(() => "");
    const literals = css.replace(/\/\*[\s\S]*?\*\//g, "").match(/#(?:[0-9a-f]{3,8})\b|rgba?\(|hsla?\(/gi) ?? [];
    assert.deepEqual(literals.filter(value => !/^#0+$/.test(value)), [], `${file} must derive colours from tokens`);
  }
});
```

(Allow the only literal fallbacks inside `var(--x, …)` by keeping them token-based too; the `--cursor-text-red-primary` fallback becomes `var(--cursor-danger)`.)

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/codex-thread-presentation.test.mjs`
Expected: FAIL on `dot-messages.css` (`#e25b58`, `#519968`, `#0004`) and `message-action-ui.css` is not in the list but gets the same cleanup.

- [ ] **Step 3: Rewrite the token layer and bubble in `dot-messages.css`**

Replace the first rule and the user-bubble rules:

```css
.cw-shell .sand-virtual-transcript {
  /* Codex thread tokens on Cursor's palette. */
  --codex-chat-font-size: var(--codex-chat-font-size, 14px);
  --codex-leading-relaxed: 1.625;
  --codex-item-gap: 16px;
  --codex-grouped-item-gap: 4px;
  --codex-turn-gap: 32px;
  --codex-text-30: color-mix(in srgb, var(--cursor-text-primary) 30%, transparent);
  --codex-text-40: color-mix(in srgb, var(--cursor-text-primary) 40%, transparent);
  --codex-text-50: color-mix(in srgb, var(--cursor-text-primary) 50%, transparent);
  --codex-text-60: color-mix(in srgb, var(--cursor-text-primary) 60%, transparent);
  --codex-user-bubble: color-mix(in srgb, var(--cursor-base) 5%, transparent);
  --conversation-font-size: var(--codex-chat-font-size, 14px);
  --conversation-line-height: calc(var(--codex-chat-font-size, 14px) * 1.625);
  --conversation-block-gap: calc(var(--codex-chat-font-size, 14px) / 4 * 4);
  --conversation-list-item-gap: .5em;
  -webkit-font-smoothing: antialiased;
}
html:is([data-theme="cursor-dark"], [data-theme="dark"]) .cw-shell .sand-virtual-transcript { --codex-user-bubble: color-mix(in srgb, var(--cursor-base) 14%, transparent); }
.cw-shell .sand-transcript-item > :has(.sand-message, .sand-user-message-group) { margin-block: max(0px, calc(var(--codex-item-gap) - var(--transcript-previous-trailing, 0px))) 0; }
.cw-shell .sand-transcript-item > :has(.sand-message[data-group-start="true"], .sand-user-message-group[data-group-start="true"]) { margin-block-start: max(0px, calc(var(--codex-turn-gap) - var(--transcript-previous-trailing, 0px))); }
.cw-shell .sand-virtual-transcript .sand-message[data-role="user"] { width: fit-content; margin-inline-start: auto; max-width: min(456px, 100%); padding: 8px 12px; border-radius: 16px; corner-shape: superellipse(1); background: var(--codex-user-bubble); }
.cw-shell .sand-virtual-transcript .sand-message[data-role="user"], .cw-shell .sand-virtual-transcript .sand-message[data-role="user"] .sand-message-prose { --conversation-font-size: var(--codex-chat-font-size, 14px); --conversation-line-height: calc(var(--codex-chat-font-size, 14px) + 4px); --conversation-block-gap: 20px; letter-spacing: -.01em; }
.cw-shell .sand-user-message-group { gap: 4px; }
```

Replace the prose metrics block with Codex `_MarkdownContent_`:

```css
.cw-shell .sand-virtual-transcript .sand-message-prose { --conversation-list-before-gap: .5em; --conversation-list-after-gap: 1em; font-family: var(--cursor-font-family-sans); font-size: var(--conversation-font-size); line-height: var(--conversation-line-height); letter-spacing: 0; color: inherit; }
.cw-shell .sand-virtual-transcript .sand-message-prose p { margin-block: calc(var(--codex-chat-font-size, 14px) / 4 * 4); }
.cw-shell .sand-virtual-transcript .sand-message-prose h1 { font-size: 1.75em; font-weight: 600; letter-spacing: -.04rem; line-height: 1.222; margin: 0 0 .5rem; }
.cw-shell .sand-virtual-transcript .sand-message-prose h2 { font-size: 1.5em; font-weight: 600; line-height: 1.222; margin: 2rem 0 1rem; }
.cw-shell .sand-virtual-transcript .sand-message-prose h3 { font-size: 1.25em; font-weight: 600; line-height: 1.3; margin: 1.125rem 0 .625rem; }
.cw-shell .sand-virtual-transcript .sand-message-prose h4 { font-size: 1em; font-weight: 600; line-height: 1.5; margin: 1rem 0 .5rem; }
.cw-shell .sand-virtual-transcript .sand-message-prose :is(h5, h6) { font-size: 1em; line-height: 1.5; }
.cw-shell .sand-virtual-transcript .sand-message-prose :is(ul, ol) { margin: .5em 0 1em; padding-inline-start: 1.625em; }
.cw-shell .sand-virtual-transcript .sand-message-prose li { min-height: 1.5em; margin: .5em 0; padding-inline-start: .375em; }
.cw-shell .sand-virtual-transcript .sand-message-prose li::marker { color: var(--cursor-text-secondary); font-weight: 500; }
.cw-shell .sand-virtual-transcript .sand-message-prose :not(pre) > code { padding: 1px .3rem; border-radius: .25rem; background: color-mix(in srgb, var(--cursor-base) 4%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--cursor-base) 8%, transparent); color: inherit; font-size: .875em; font-weight: 500; }
html:is([data-theme="cursor-dark"], [data-theme="dark"]) .cw-shell .sand-virtual-transcript .sand-message-prose :not(pre) > code { background: color-mix(in srgb, var(--cursor-base) 10%, transparent); }
.cw-shell .sand-virtual-transcript .sand-message-prose blockquote { position: relative; margin: 0 !important; padding: .25em 0 .25rem 24px !important; border: 0; color: var(--cursor-text-secondary); }
.cw-shell .sand-virtual-transcript .sand-message-prose blockquote::before { content: ""; position: absolute; inset-block: 0; inset-inline-start: 0; width: .25rem; border-radius: 2px; background: color-mix(in srgb, var(--cursor-base) 15%, transparent); }
.cw-shell .sand-virtual-transcript .sand-message-prose hr { margin: 2em 0; border: 0; border-top: 1px solid color-mix(in srgb, var(--cursor-base) 10%, transparent); }
.cw-shell .sand-virtual-transcript .sand-message-prose table { width: 100%; margin: 2em 0; border-collapse: separate; border-spacing: 0; font-size: .875em; line-height: 1.71429; }
.cw-shell .sand-virtual-transcript .sand-message-prose th { padding: 8px; border: 0; border-bottom: 1px solid var(--cursor-stroke-primary); text-align: start; font-weight: 600; }
.cw-shell .sand-virtual-transcript .sand-message-prose td { padding: 10px 8px; border: 0; border-bottom: 1px solid var(--cursor-stroke-secondary); vertical-align: top; }
.cw-shell .sand-virtual-transcript .sand-message-prose :is(th, td):first-child { padding-inline-start: 0; }
.cw-shell .sand-virtual-transcript .sand-message-prose :is(th, td):last-child { padding-inline-end: 0; }
.cw-shell .sand-virtual-transcript .sand-message-prose tbody tr:last-child td { border-bottom: 0; }
.cw-shell .sand-code-figure { border: 1px solid var(--cursor-stroke-secondary); border-radius: 8px; background: var(--cursor-bg-quinary); }
.cw-shell .sand-code-block { padding: 14px 40px 14px 16px; font: .875em/1.5 var(--cursor-font-family-mono); }
```

Activity-row spacing: replace the `.sand-agent-output-row, .sand-outline-item { margin: 10px 0 }` rules with `margin-block: max(0px, calc(var(--codex-item-gap) - var(--transcript-previous-trailing, 0px))) 0` and set `transcriptTrailingSpacing` for `thinking`/`tool-call` to 16 in `transcript.tsx`, so consecutive activity rows sit exactly 16 px apart. Assistant actions row (`message-action-ui.css`): `margin: 6px 0 0; min-height: 20px; gap: 2px; transform: translateX(-4px)`; buttons `width: 28px; height: 28px; padding: 6px; border-radius: 6px`. Replace literal `#e25b58`/`#519968`/`#0004`/`#ffffff25`/`#28282a`/`#eee`/`#999`/`#ffffff12`/`#0a84ff` fallbacks with tokens (`var(--cursor-danger)`, `var(--cursor-success)`, `var(--cursor-box-shadow-md)`, `var(--cursor-stroke-secondary)`, `var(--cursor-bg-elevated)`, `var(--cursor-text-primary)`, `var(--cursor-text-tertiary)`, `var(--cursor-bg-quaternary)`, `var(--cursor-stroke-focused)`).

`streaming-message-reveal.css`: `.sand-message-reveal-segment { animation: sand-message-reveal 500ms ease-out both; }` (Codex `_reveal-response-word` .5s ease-out); keep the delay variable.

`conversation-surface.css`: bottom padding `calc(var(--conversation-composer-inset) + 32px)` (already), top `+ 32px` (already) — no change beyond confirming; add `scroll-margin-top: 16px` on `.sand-message-row[data-role="user"]` for the rail.

- [ ] **Step 4: Run tests**

Run: `node --test tests/codex-thread-presentation.test.mjs tests/user-message-content.test.mjs && npm run typecheck && npm run frontend:build`
Expected: PASS; build succeeds.

---

### Task 7: Chat minimap

**Files:**
- Create: `frontend/src/recovered/features/conversation/workspace/conversation-minimap-model.ts`
- Create: `frontend/src/recovered/features/conversation/workspace/conversation-minimap.tsx`
- Create: `frontend/src/recovered/features/conversation/workspace/conversation-minimap.css`
- Modify: `frontend/src/recovered/features/conversation/workspace/transcript-window.tsx:170-178` (`scrollToEntry` align) and `:286-302` (navigation effect)
- Modify: `frontend/src/recovered/features/conversation/workspace/transcript.tsx` (mount; `scrollToEntryRef` passes `align`)
- Test: `tests/conversation-minimap.test.mjs`

**Interfaces:**
- Produces: `MINIMAP_MIN_TURNS = 4`, `MINIMAP_GROUP_SIZE = 64`, `MINIMAP_MIN_GUTTER = 48`, `MINIMAP_CONTENT_WIDTH = 736`.
- Produces: `projectMinimapTurns(entries): readonly MinimapTurn[]` with `MinimapTurn = { id: string; entryId: string; index: number; title: string; description?: string; attachmentCount: number }`.
- Produces: `minimapCurrentRange(visible: ReadonlySet<string>, order: readonly string[], previous: readonly string[]): readonly string[]` (first…last visible, else previous).
- Produces: `ConversationMinimap({ entries, viewportRef, scrollToEntry(id, options: { align: "start" }): boolean, host: HTMLElement | null }): ReactNode` (portals into `host`).
- Consumes: `transcriptWindow.scrollToEntry(id, { align })` from `useTranscriptWindow`.

- [ ] **Step 1: Write failing tests**

Create `tests/conversation-minimap.test.mjs` (harness as in Task 1; fixture exports `projectMinimapTurns`, `minimapCurrentRange`, `MINIMAP_MIN_TURNS`, `ConversationTranscript`, `act`, `createElement`, and `mountTranscript(props)` that mounts `ConversationTranscript` inside `div.sand-chat-stage` with a `style="position:relative;width:900px"` host):

```js
const user = (n, text = `Question ${n}`) => ({ kind: "message", id: `u${n}`, role: "user", author: "You", text, timestampMs: n * 10 });
const agent = (n, text = `Answer ${n}`) => ({ kind: "message", id: `a${n}`, role: "assistant", author: "Agent", text, timestampMs: n * 10 + 5 });
const thread = count => Array.from({ length: count }, (_, i) => [user(i + 1), agent(i + 1)]).flat();

test("turns project one rail item per visible prompt with plain-text titles and reply previews", () => {
  const turns = projectMinimapTurns([user(1, "# Fix **the** bug\nmore"), { kind: "thinking", id: "r", text: "", timestampMs: 11 }, agent(1, "> Sure, *done*."),
    { ...user(2), hidden: true }, agent(2), user(3, "x".repeat(300)), { kind: "message", id: "a3", role: "assistant", author: "Agent", text: "", timestampMs: 36, attachments: [{ id: "f", path: "/f.png", name: "f.png" }] }]);
  assert.equal(turns.length, 2);
  assert.deepEqual(turns[0], { id: "u1", entryId: "u1", index: 0, title: "Fix the bug", description: "Sure, done.", attachmentCount: 0 });
  assert.equal(turns[1].title.length, 200); assert.equal(turns[1].attachmentCount, 1); assert.equal(turns[1].description, undefined);
});

test("the current range spans first to last visible turn and survives a viewport with no prompt", () => {
  const order = ["u1", "u2", "u3", "u4", "u5"];
  assert.deepEqual(minimapCurrentRange(new Set(["u2", "u4"]), order, []), ["u2", "u3", "u4"]);
  assert.deepEqual(minimapCurrentRange(new Set(), order, ["u3"]), ["u3"]);
});

test("the rail appears from four turns, marks the current turn, navigates, and scrubs", async t => {
  const view = await mountTranscript({ conversationKey: "rail", entries: thread(3) });
  t.after(() => view.unmount());
  assert.equal(document.querySelector(".sand-minimap"), null, "three turns stay quiet");
  await view.render({ conversationKey: "rail", entries: thread(6) });
  const rail = document.querySelector(".sand-minimap");
  assert.ok(rail, "four or more turns show the rail");
  assert.equal(rail.querySelectorAll(".sand-minimap__item").length, 6);
  assert.equal(rail.querySelector('.sand-minimap__item[aria-current="true"]').dataset.turnId, "u6", "a fresh thread follows the latest turn");
  assert.equal(rail.querySelector('[data-direction="next"]').disabled, true);
  await act(async () => { rail.querySelector('.sand-minimap__item[data-turn-id="u2"]').click(); });
  assert.equal(view.lastScroll?.id, "u2"); assert.equal(view.lastScroll?.align, "start");
  await act(async () => { rail.querySelector('[data-direction="previous"]').click(); });
  assert.equal(view.lastScroll?.id, "u1", "previous moves one turn up from the first visible turn");
  const item4 = rail.querySelector('.sand-minimap__item[data-turn-id="u4"]');
  await act(async () => { item4.dispatchEvent(new window.PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 })); });
  assert.equal(rail.querySelector(".sand-minimap__list").dataset.scrubbing, "true");
  await act(async () => { item4.dispatchEvent(new window.PointerEvent("pointerup", { bubbles: true, pointerId: 1 })); });
  assert.equal(rail.querySelector(".sand-minimap__list").dataset.scrubbing, undefined);
});

test("the rail hides when the gutter beside the 736px column is narrower than 48px", async t => {
  const view = await mountTranscript({ conversationKey: "narrow", entries: thread(5), hostWidth: 800 });
  t.after(() => view.unmount());
  assert.equal(document.querySelector(".sand-minimap"), null);
});
```

`mountTranscript` wraps `ConversationTranscript` and records `scrollToEntry` calls by passing `transcriptHandleRef` and spying on the window's `scrollToEntry` through a `data-minimap-scroll` custom event dispatched by the rail (`view.lastScroll`). Host width is set via `host.getBoundingClientRect = () => ({ width: hostWidth })` before mounting; the rail reads the host width with `getBoundingClientRect` and a `ResizeObserver`.

- [ ] **Step 2: Run to verify failure**

Run: `node --test tests/conversation-minimap.test.mjs`
Expected: FAIL (module missing).

- [ ] **Step 3: Model**

```ts
import type { ConversationTranscriptEntry } from "./model";
import { isHiddenTranscriptUserMessage } from "./model";
import { messageMarkdownPlainText } from "./message-markdown-model";

export const MINIMAP_MIN_TURNS = 4;         // Codex: items.length < 4 → null
export const MINIMAP_GROUP_SIZE = 64;       // Codex `J = 64`
export const MINIMAP_MIN_GUTTER = 48;       // Codex `offset >= 48`
export const MINIMAP_CONTENT_WIDTH = 736;
const PREVIEW_LIMIT = 200;

export interface MinimapTurn { readonly id: string; readonly entryId: string; readonly index: number; readonly title: string; readonly description?: string; readonly attachmentCount: number }

function preview(text: string): string {
  const plain = messageMarkdownPlainText(text).replace(/\s+/gu, " ").trim();
  return plain.length > PREVIEW_LIMIT ? plain.slice(0, PREVIEW_LIMIT) : plain;
}

/** One rail item per visible prompt; the first reply of the turn is its preview. */
export function projectMinimapTurns(entries: readonly ConversationTranscriptEntry[]): readonly MinimapTurn[] {
  const turns: MinimapTurn[] = [];
  let current: { id: string; description?: string; attachmentCount: number } | null = null;
  const flush = () => { /* no-op: turns are pushed eagerly, replies patch the last one */ };
  for (const entry of entries) {
    if (entry.kind === "message" && entry.role === "user") {
      if (isHiddenTranscriptUserMessage(entry)) { current = null; continue; }
      const text = preview(entry.text) || (entry.attachments?.length ? "Attachment" : "(No content)");
      turns.push({ id: entry.id, entryId: entry.id, index: turns.length, title: text, attachmentCount: 0 });
      current = turns.at(-1)!;
      continue;
    }
    if (current == null) continue;
    const last = turns.at(-1)!;
    if (entry.kind === "message" && entry.role === "assistant") {
      const description = last.description ?? (preview(entry.text) || undefined);
      const attachmentCount = last.attachmentCount + (entry.attachments?.length ?? 0);
      turns[turns.length - 1] = { ...last, ...(description == null ? {} : { description }), attachmentCount };
    }
  }
  flush();
  return turns;
}

/** Codex: the current band runs from the first to the last visible prompt; nothing visible keeps the previous band. */
export function minimapCurrentRange(visible: ReadonlySet<string>, order: readonly string[], previous: readonly string[]): readonly string[] {
  const first = order.findIndex(id => visible.has(id));
  if (first < 0) return previous;
  const last = order.findLastIndex(id => visible.has(id));
  return order.slice(first, last + 1);
}
```

- [ ] **Step 4: Transcript window alignment**

In `transcript-window.tsx`: `navigationRef` becomes `useRef<{ id: string; align: "center" | "start" } | null>(null)`; `scrollToEntry(entryId, options?: { align?: "center" | "start" })` stores `{ id: entryId, align: options?.align ?? "center" }`; `rangeForViewport` uses `navigationRef.current?.id`; in the navigation layout effect compute `const target = navigationRef.current?.align === "start" ? metricsRef.current.contentTop + navigationRow.start - topInset - 16 : metricsRef.current.contentTop + navigationRow.start + size / 2 - center;` and `setScrollTop(target)`. The `pinElement`/`navigationPosition` lookups use `.id`.

- [ ] **Step 5: Rail component**

Create `conversation-minimap.tsx` implementing the spec §3.2 with this structure (classes are what the tests and CSS use):

```tsx
<nav aria-label="User messages" className="sand-minimap" data-side="right">
  <button className="sand-minimap__nav" data-direction="previous" aria-label="Previous turn" title="Previous turn" disabled={…}><svg viewBox="0 0 10 6"><path d="M.75 5.25 5 1l4.25 4.25"/></svg></button>
  <div className="sand-minimap__list" data-scrubbing={scrubbing || undefined} ref={listRef} onPointerDownCapture onPointerMove onPointerUpCapture onLostPointerCapture onPointerLeave>
    {groups.map(group => <div className="sand-minimap__group" style={{ height: group.length * 10 }}>{group.map(turn =>
      <button className="sand-minimap__item" type="button" data-turn-id={turn.id} data-scrub-target={scrubTarget === turn.id || undefined} aria-current={current.has(turn.id) ? "true" : undefined} aria-label={`Jump to user message ${turn.index + 1}`} onClick onFocus onPointerEnter>
        <span className="sand-minimap__marker" data-neighbor-distance={…}><span className="sand-minimap__line" /></span>
      </button>)}</div>)}
  </div>
  <button className="sand-minimap__nav" data-direction="next" …/>
</nav>
```

The preview uses `SandAnchoredTooltip` (Task 2) with `placement="right"`, `offset={0}`, `title={turn.title}`, `aside={`${turn.index + 1} / ${turns.length}`}`, `description={turn.description ?? (turn.attachmentCount ? `${turn.attachmentCount} attachments` : "(No response yet)")}`; it opens 80 ms after pointer enter/focus and closes 100 ms after leaving unless scrubbing. Scroll spy: `IntersectionObserver` over `viewport.querySelectorAll('.sand-message-row[data-role="user"][data-entry-id]')` with `root: viewport`, `rootMargin: "-16px 0px 0px 0px"`, re-run through a `MutationObserver` on the viewport; fallback (no IO) computes visibility from `getBoundingClientRect` on scroll. Gutter check: `host.getBoundingClientRect().width` via `ResizeObserver`; render `null` below `MINIMAP_MIN_TURNS` turns or `(width - 736) / 2 < 48`. Navigation dispatches `host.dispatchEvent(new CustomEvent("sand-minimap-scroll", { detail: { id, align: "start" } }))` after calling `scrollToEntry(id, { align: "start" })` and flashes `.sand-message[data-role="user"]` inside the target row by setting `data-minimap-flash` for 1000 ms (CSS keyframes). Render with `createPortal(node, host)`.

- [ ] **Step 6: Stylesheet (Codex rail, exact)**

```css
.sand-minimap { position: absolute; z-index: 20; top: 50%; left: 16px; display: flex; flex-direction: column; align-items: flex-start; width: fit-content; transform: translateY(-50%); color: var(--cursor-text-secondary); animation: sand-minimap-enter 150ms ease-out both; }
@keyframes sand-minimap-enter { from { opacity: 0; } }
.sand-minimap__list { display: flex; flex-direction: column; max-height: min(70vh, 40rem); overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; --edge-fade-distance: 2.5rem; }
.sand-minimap__list::-webkit-scrollbar { display: none; }
@property --sand-minimap-top-fade { syntax: "<length>"; inherits: false; initial-value: 0px; }
@property --sand-minimap-bottom-fade { syntax: "<length>"; inherits: false; initial-value: 0px; }
@keyframes sand-minimap-edge-fade { 0%, 1% { --sand-minimap-top-fade: 0px; --sand-minimap-bottom-fade: 2.5rem; } 99%, 100% { --sand-minimap-top-fade: 2.5rem; --sand-minimap-bottom-fade: 0px; } }
@supports (animation-timeline: scroll(self y)) { .sand-minimap__list { mask: linear-gradient(to bottom in oklch, oklch(60% 0 0 / 0), oklch(85% 0 0) var(--sand-minimap-top-fade) calc(100% - var(--sand-minimap-bottom-fade)), oklch(60% 0 0 / 0)); animation: sand-minimap-edge-fade linear both; animation-timeline: scroll(self y); } }
.sand-minimap__group { display: flex; flex-direction: column; flex-shrink: 0; width: 36px; content-visibility: auto; }
.sand-minimap__item { display: flex; align-items: center; flex-shrink: 0; width: 36px; height: 10px; margin: 0; padding: 0; border: 0; background: transparent; color: inherit; cursor: pointer; outline: none; }
.sand-minimap__marker { --marker-progress: 0; position: relative; display: flex; width: 26px; height: 2px; color: var(--cursor-text-secondary); opacity: .4; }
.sand-minimap__line { width: 100%; height: 100%; background: currentColor; transform: scaleX(calc(.2308 + .7692 * var(--marker-progress))); transform-origin: 0; transition: transform .16s linear(0, .398 10%, .682 20%, .843 30%, .925 40%, .972 50%, 1.004 60%, 1.008 70%, 1.003 80%, 1); }
.sand-minimap__item[aria-current="true"] .sand-minimap__marker { color: var(--cursor-text-primary); opacity: .6; }
.sand-minimap__item:is(:focus-visible, [data-scrub-target]) .sand-minimap__marker { --marker-progress: 1; color: var(--cursor-text-primary); opacity: 1; }
:is(.sand-minimap__item:has(+ .sand-minimap__item[data-scrub-target]), .sand-minimap__item[data-scrub-target] + .sand-minimap__item) .sand-minimap__marker, .sand-minimap__list[data-scrubbing] .sand-minimap__marker[data-neighbor-distance="1"] { --marker-progress: .7; }
:is(.sand-minimap__item:has(+ .sand-minimap__item + .sand-minimap__item[data-scrub-target]), .sand-minimap__item[data-scrub-target] + .sand-minimap__item + .sand-minimap__item) .sand-minimap__marker, .sand-minimap__list[data-scrubbing] .sand-minimap__marker[data-neighbor-distance="2"] { --marker-progress: .4; }
:is(.sand-minimap__item:has(+ .sand-minimap__item + .sand-minimap__item + .sand-minimap__item[data-scrub-target]), .sand-minimap__item[data-scrub-target] + .sand-minimap__item + .sand-minimap__item + .sand-minimap__item) .sand-minimap__marker, .sand-minimap__list[data-scrubbing] .sand-minimap__marker[data-neighbor-distance="3"] { --marker-progress: .2; }
.sand-minimap__list[data-scrubbing] .sand-minimap__line { transition-duration: 0s; }
.sand-minimap__list:has([data-scrub-target]) .sand-minimap__item[aria-current="true"]:not([data-scrub-target]) .sand-minimap__marker { color: var(--cursor-text-secondary); opacity: .4; }
@media (hover: hover) {
  .sand-minimap__list:not([data-scrubbing]):not(:has([data-scrub-target])):hover .sand-minimap__item[aria-current="true"]:not(:hover):not(:focus-visible) .sand-minimap__marker { color: var(--cursor-text-secondary); opacity: .4; }
  .sand-minimap__list:not([data-scrubbing]):not(:has([data-scrub-target])):hover :is(.sand-minimap__item:has(+ .sand-minimap__item:hover), .sand-minimap__item:hover + .sand-minimap__item) .sand-minimap__marker { --marker-progress: .7; }
  .sand-minimap__list:not([data-scrubbing]):not(:has([data-scrub-target])):hover :is(.sand-minimap__item:has(+ .sand-minimap__item + .sand-minimap__item:hover), .sand-minimap__item:hover + .sand-minimap__item + .sand-minimap__item) .sand-minimap__marker { --marker-progress: .4; }
  .sand-minimap__list:not([data-scrubbing]):not(:has([data-scrub-target])):hover :is(.sand-minimap__item:has(+ .sand-minimap__item + .sand-minimap__item + .sand-minimap__item:hover), .sand-minimap__item:hover + .sand-minimap__item + .sand-minimap__item + .sand-minimap__item) .sand-minimap__marker { --marker-progress: .2; }
  .sand-minimap__list:not([data-scrubbing]):not(:has([data-scrub-target])):hover .sand-minimap__item:hover .sand-minimap__marker { --marker-progress: 1; color: var(--cursor-text-primary); opacity: 1; }
}
.sand-minimap__nav { display: flex; align-items: center; justify-content: flex-start; width: 32px; height: 20px; margin: 0; padding: 0 4px; border: 0; background: transparent; color: var(--cursor-text-secondary); opacity: 0; cursor: pointer; transition: opacity 150ms ease; }
.sand-minimap__nav > svg { width: 10px; height: 6px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.sand-minimap__nav[data-direction="next"] > svg { transform: rotate(180deg); }
.sand-minimap:is(:hover, :focus-within) .sand-minimap__nav, .sand-minimap__nav:focus-visible { opacity: 1; }
.sand-minimap__nav:hover { color: var(--cursor-text-primary); }
.sand-minimap__nav:disabled { opacity: 0 !important; pointer-events: none; }
@media (pointer: coarse) { .sand-minimap__nav { opacity: 1; } }
.cw-shell .sand-virtual-transcript .sand-message[data-role="user"][data-minimap-flash] { animation: sand-minimap-flash 1s cubic-bezier(.23, 1, .32, 1) both; }
@keyframes sand-minimap-flash { 0%, 35% { background-color: color-mix(in srgb, var(--cursor-text-primary) 14%, transparent); } 100% { background-color: var(--codex-user-bubble); } }
html[data-praxa-reduce-motion="on"] :is(.sand-minimap, .sand-minimap__line, .sand-minimap__nav) { animation: none; transition: none; }
@media (prefers-reduced-motion: reduce) { html:not([data-praxa-reduce-motion="off"]) :is(.sand-minimap, .sand-minimap__line, .sand-minimap__nav) { animation: none; transition: none; } }
```

- [ ] **Step 7: Mount in the transcript**

In `ConversationTranscript`: `const [minimapHost, setMinimapHost] = useState<HTMLElement | null>(null);` set from `bindViewport` (`viewport?.parentElement ?? null`); render `<ConversationMinimap entries={entries} host={minimapHost} viewportRef={transcriptRef} scrollToEntry={(id, options) => scrollToEntryRef.current(id, options)} />` after the window list. `scrollToEntryRef.current` gains an `options` parameter and forwards it to `transcriptWindow.scrollToEntry(group?.representativeId ?? entryId, options)`.

- [ ] **Step 8: Run tests**

Run: `node --test tests/conversation-minimap.test.mjs tests/user-message-content.test.mjs tests/side-chat-instant-send.test.mjs && npm run typecheck`
Expected: PASS.

---

### Task 8: Shell refinement pass, documentation, verification, and adversarial review

**Files:**
- Modify: `frontend/src/production/codex-workspace/REFERENCE.md` (addendum)
- Modify (only where §3.4 of the spec lists a deviation): `frontend/src/production/codex-workspace/workspace.css`, `frontend/src/recovered/features/conversation/workspace/chat-header.css`, `composer-ui.css`, `sidebar-codex.css`
- Test: full affected suites, typecheck, build

- [ ] **Step 1: Apply the checklist**

For each item in spec §3.4 that is not yet done by Tasks 1-7 (items 1-6 are), confirm the measured value against the Codex/Cursor source named in the spec and leave a one-line comment at the rule. Record any additional deviation found in the completion report without changing it.

- [ ] **Step 2: REFERENCE.md addendum**

Append a section "Codex thread parity, minimap and duotone tooltips (26.1007)" summarising: source chunks used, the token mapping table, the rail geometry, the tooltip delegate contract (`title` → `data-tooltip-title`, `data-tooltip-aside`, `data-tooltip-description`, `aria-keyshortcuts`), and the orb migration (A4).

- [ ] **Step 3: Verification**

Run: `npm run typecheck && npm run frontend:build && node --test tests/duotone-tooltip.test.mjs tests/conversation-minimap.test.mjs tests/codex-thread-presentation.test.mjs tests/user-message-content.test.mjs tests/inference-response-metadata.test.mjs tests/transcript-activity.test.mjs tests/conversation-summary-panel.test.mjs tests/subagent-side-panel.test.mjs tests/chat-export.test.mjs tests/message-copy-actions.test.mjs tests/side-chat-instant-send.test.mjs tests/agent-activity-presentation.test.mjs`
Expected: all PASS; then `npm test` for the whole suite.

- [ ] **Step 4: Review diff and adversarial review**

```bash
cd "$HOME/Downloads/Nullwright"
S="$PWD/.cache/scratchpad"
diff -ruN "$S/before/frontend-src" frontend/src > "$S/review/tree.patch"; diff -ruN "$S/before/tests" tests >> "$S/review/tree.patch"; diff -u "$S/before/codex-appearance.ts" source/shared/codex-appearance.ts >> "$S/review/tree.patch"
```

Dispatch `codex-reviewer` and `claude-reviewer` in parallel with the task summary, FILES CHANGED list and the patch path; fix BLOCKER/MAJOR findings, re-run Step 3, and report.

- [ ] **Step 5 (optional, runtime claim): launch the dev app**

Run: `npm run start:praxa-ui -- --skip-native-build` only if `/Applications/Praxa.app` or the cached runtime resolves; otherwise report that runtime verification was not performed.
