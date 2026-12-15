# Codex thread parity, chat minimap, and duotone tooltips — design

Date: 2026-10-10. Status: approved by the orchestrating session under the
autonomous-run assumptions below (the owner was not available for the usual
brainstorm gate; every judgment call is listed so it can be overridden).

## 1. Understanding

What was asked (owner's words, paraphrased):

1. Add a chat minimap "like Codex" on the left side of the conversation, using
   the Notra `chat-minimap` component as the behavioural example.
2. Use the Notra duotone tooltip for every tooltip in the app.
3. Review and refine the rest of the app shell (layout, borders, sidebar,
   spacing, padding, inputs, CSS) to match the Codex app, presented with
   Cursor's styles, without breaking the customizable theme.
4. Make the agent's streamed output match the Codex app pixel for pixel:
   Thread, Message, Thinking, Reasoning, Search, Activity, Source chip, Actions.

Who it is for: the owner's Praxa desktop renderer (`frontend/`), already a
Codex-layout/Cursor-material hybrid documented in
`frontend/src/production/codex-workspace/REFERENCE.md`.

Success looks like: the conversation route renders turns with Codex's exact
geometry, colours derived from the installed Cursor Glass tokens so the
Appearance settings keep working; a left-gutter rail that maps user turns with
Codex's marker behaviour and a hover preview; one tooltip look everywhere.

### Sources of truth (inspected read-only)

- Codex: `/Applications/ChatGPT.app` 26.1007.21159, renderer extracted from
  `Contents/Resources/app.asar` → `webview/assets`. Key chunks:
  `thread-user-message-navigation-rail-298707f5eb6d.js` and
  `floating-navigation-rail-layout-17bd6c59412b.css` (rail);
  `sites-end-resource-61eec7d61437.js` (reasoning `qT`, web search `UD`,
  exec rows `aC`, activity units `jO`, turn actions);
  `app-primary-5433e23a397e.js` (`BJe` activity header, `qJe` icon+summary
  row, `UJe` header/body, `FJe` chevron); `user-message-c95832d5d2e5.js`;
  `collapsed-turn-disclosure-93774e31d26d.js` (Worked for);
  `app-shared-9a94b907ed47.css` CSS modules (`_Tooltip_`, `_ExpandedEntry*`,
  `_SourceItem_`, `_cadencedShimmer*`, `_MarkdownRoot_`, `_compactMessageBubble_`);
  `markdown-9f1e6043ad02.css`; `thread-scroll-layout-*.js/css`.
- Cursor: `/Applications/Cursor.app` 3.24.10 `workbench.glass.main.css`
  (`--cursor-*` tokens, `.workbench-hover.compact`,
  `.composer-thinking-hover-tooltip`).
- Notra: `github.com/usenotra/notra` —
  `apps/ui/registry/notra/chat-minimap/**`,
  `apps/ui/src/components/duotone-tooltip.astro`,
  `apps/dashboard/src/components/chat/chat-minimap-rail.tsx`.

### Assumptions (owner can override any of these)

- A1. "Codex app" means the installed ChatGPT app's Work/local-conversation
  route. Pixel values come from its extracted CSS/JS, not from screenshots
  (screen capture of the running app needs a computer-use grant that an
  autonomous session cannot obtain).
- A2. Theme safety: every Codex measurement is expressed through the existing
  `--cursor-*` / `--codex-*` semantic tokens that
  `appearance-preferences.ts` rewrites. Codex's few hard-coded neutrals
  (user bubble #f3f3f3 / #414141, text alphas 30/40/50/60 %) become mixes of
  `--cursor-base`, so custom themes retain them proportionally.
- A3. The rail shows from 4 user turns (Codex `items.length < 4 → null`),
  only when the left gutter beside the 736 px column is at least 48 px
  (Codex `offset ≥ 48`). It carries the Notra previous/next buttons because
  the owner's example includes them.
- A4. The Praxa thinking orb leaves the thread's Thinking row and the
  streaming footer, because Codex renders reasoning with a shimmer label and
  a disclosure chevron and nothing else. The orb component is untouched and
  still used elsewhere (sidebar status, approvals).
- A5. The 300-odd native `title=` tooltips are converted by one document-level
  delegate instead of editing 40 files. A handful of hot spots get explicit
  descriptions/asides through data attributes.
- A6. Source chips never fetch remote favicons (privacy); they use the
  bundled globe glyph inside Codex's circular favicon box.
- A7. The orchestrated pipeline cannot run here (not a git repository, so no
  worktrees). Implementation is inline with TDD; a unified diff of the touched
  files is produced from before/after snapshots and handed to the
  `codex-reviewer` and `claude-reviewer` agents for the adversarial review the
  owner's workflow requires.

## 2. Scope

In scope: `frontend/src` (conversation workspace, shared ui, codex-workspace
styles, renderer root wiring), `tests/` additions, this spec, and the
REFERENCE.md addendum. Out of scope: Home/Settings/Plugins pages beyond what
inherits from tokens and tooltips; side-chat composer; Electron main process;
Windows renderer parity beyond CSS.

## 3. Architecture

Four units, each with one owner and a typed boundary.

### 3.1 Duotone tooltip (`frontend/src/recovered/ui/`)

Files: `duotone-tooltip.tsx`, `duotone-tooltip.css`,
`title-tooltip-delegate.tsx`; edits to `sand-floating-primitives.tsx`
(`SandTooltip`, new `SandAnchoredTooltip`), `sand-floating-primitives.css`,
`desktop-controls.css`, `codex-workspace/workspace.css`,
`context-reference-chip.css`.

Surface (`DuotoneTooltipSurface`):

```
<div class="duo-tooltip" data-variant="rich|compact">
  <div class="duo-tooltip__band"><span class="duo-tooltip__title"/><span class="duo-tooltip__aside"/></div>
  <div class="duo-tooltip__card">…</div>
</div>
```

- Rich (title + description): band = title (12 px / 16 px, weight 590,
  `--cursor-text-primary`, truncated) and optional aside (11 px / 14 px,
  tabular, `--cursor-text-tertiary`), `padding: 8px 12px 28px`, top corners
  16 px, border 1 px `--cursor-stroke-secondary` (no bottom), background
  `color-mix(in srgb, var(--cursor-base) 6%, var(--cursor-bg-elevated))`.
  Card overlaps the band by 20 px (`margin-top: -20px`), 16 px corners,
  background `var(--glass-surface-background)` with `--glass-blur`
  (Cursor glass), border 1 px, `padding: 10px 12px`, 12 px / 16 px
  `--cursor-text-secondary`, shadow `--cursor-box-shadow-md`. Width 288 px
  (Notra `w-72`), max `calc(100vw - 16px)`.
- Compact (title only): same chrome, but the card holds the title and the
  band is a 6 px muted lip above it (the band keeps the aside when present).
  Width `max-content`, max 320 px. This keeps two tones without an empty box.
- Motion: 150 ms ease-out, opacity 0→1 with a 4 px translate toward the
  anchor (Notra); reduced motion disables the transform. Positioning,
  flipping and portal/top-layer handling stay in `FloatingSurface`.

`SandTooltip` gains `title`, `aside`, `description`; the legacy `content`
prop maps to `title` when it is a string, otherwise to `description` with the
trigger's accessible name as the title. Its 4 call sites are updated (rail
navigation, markdown link, context chip, approval info).

`TitleTooltipDelegate` (mounted once at the renderer root): capture-phase
`pointerover` and `focusin` listeners find the nearest `[title]` or
`[data-tooltip-title]`. On first contact it moves `title` into
`data-tooltip-title` (suppressing the native tooltip) and, when the element
has neither `aria-label` nor text, copies the title into `aria-label`.
Heuristic: a single-line title of at most 60 characters renders compact;
longer or multi-line titles render rich with the element's accessible name as
the band title and the text as the card (pre-line). `data-tooltip-aside`,
`data-tooltip-description` and `aria-keyshortcuts` (rendered with ⌘ ⌥ ⇧ ⌃
glyphs on macOS) populate the band/card explicitly. Open delay 200 ms, close on
pointerout, blur, pointerdown, Escape, scroll and element removal. Elements
already wrapped by a React tooltip (`data-base-ui-tooltip-trigger`) and
`[data-tooltip="off"]` are skipped.

### 3.2 Chat minimap (`frontend/src/recovered/features/conversation/workspace/`)

Files: `conversation-minimap-model.ts` (pure),
`conversation-minimap.tsx`, `conversation-minimap.css`; edits to
`transcript.tsx` (mount + handle), `transcript-window.tsx`
(`scrollToEntry(id, { align: "start" })`), `conversation-surface.css`.

Model: `projectMinimapTurns(entries)` returns one turn per visible user
message: `{ id, entryId, index, title, description, attachmentCount }`.
Title is the first line of the user text with markdown stripped (≤ 200
chars); description is the first assistant text of that turn, same
treatment. Hidden user messages are skipped.

Rail (ported from Codex, Notra API shape):

- Mount: `ConversationTranscript` portals `<ConversationMinimap>` into the
  viewport's parent (`.sand-chat-stage`), like Codex portals into the
  scroller's parent. Position `absolute; left: 16px; top: 50%;
  translateY(-50%); z-index: 20`. Hidden when fewer than 4 turns or when
  `(surfaceWidth - 736) / 2 < 48`.
- List: `max-height: min(70vh, 40rem)`, vertical scroll with Codex's
  scroll-timeline edge fade (`--edge-fade-distance: 2.5rem`), scrollbar
  hidden, items grouped in chunks of 64 with `content-visibility: auto`.
- Item: button 36 × 10 px, marker 26 × 2 px (`currentColor`), colour
  `--cursor-text-secondary` at opacity .4; line `scaleX(.2308)` at rest
  (6 px), transition 160 ms with Codex's spring `linear(0, .398 10%, …, 1)`;
  current turn (`aria-current="true"`) `--cursor-text-primary` at .6; hovered,
  focused or scrub target: full width, opacity 1; neighbours at distance 1/2/3
  reach progress .7/.4/.2 through sibling selectors and `data-neighbor-distance`.
- Scrub: pointer capture on pointerdown; moving across items scrolls to each
  turn instantly (`data-scrubbing` disables transitions); release keeps the
  preview on the final item.
- Navigation: click or Enter scrolls the turn's user row to the top with a
  16 px margin (new `align: "start"` path in the transcript window) and
  flashes the bubble (`color-mix(in srgb, var(--cursor-text-primary) 14%,
  transparent)` → 5 %, 1 s, `cubic-bezier(.23, 1, .32, 1)`). Previous/next
  buttons (Notra, 32 × 20 px chevrons, opacity 0 until hover/focus, always on
  coarse pointers) move one turn from the first visible turn and are disabled
  at the ends.
- Scroll spy: `IntersectionObserver` over mounted user rows with Codex's
  `rootMargin: -16px 0 0 0`; the current range is first-visible → last-visible.
  When no user row is visible (a long answer fills the viewport), the last
  user row above the viewport, computed from mounted row rectangles, stays
  current; without `IntersectionObserver` the geometry path alone is used.
- Preview: rendered with the rich duotone tooltip (band = prompt title,
  aside = "n / total", card = three-line clamped response preview) to the
  right of the rail, `delay 80 ms / close 100 ms` (Notra), width 288 px.

### 3.3 Codex thread parity

Token layer scoped to `.cw-shell .sand-virtual-transcript` (in
`dot-messages.css`):

| Codex token | Value | Mapped to |
| --- | --- | --- |
| `--codex-chat-font-size` | 14 px | existing var (Appearance overrides it) |
| `--leading-relaxed` | 1.625 | assistant line-height 22.75 px |
| `--conversation-item-gap` | 16 px | gap between activity rows |
| `--conversation-grouped-item-gap` | 4 px | gap inside groups |
| `--workflow-entry-line-height` | 20 px | activity entry line height |
| `--color-text` /40 /30 /50 /60 | alphas | `color-mix(… var(--cursor-text-primary) n%, transparent)` |
| `--color-border` | 10 % / 12 % | `--cursor-stroke-secondary` |
| user bubble | #f3f3f3 / #414141 | `color-mix(in srgb, var(--cursor-base) 5% light / 14% dark, transparent)` |
| `--alpha-04` / `--alpha-08` | 4 % / 8 % | `--cursor-bg-quinary` / `--cursor-bg-tertiary` |

Component rules (all Codex-exact, from the modules named in §1):

- Thread: 736 px column (unchanged), top inset header + 32 px, bottom 32 px
  above the composer, 16 px between items of a turn, 4 px inside groups.
  Turn boundary (before a user message) 32 px. Turn containers get
  `data-turn-key` for the rail.
- Message (assistant): `MarkdownRoot` metrics — 14 px / 1.625, paragraph
  spacing 14 px (`--markdown-space × 4`), headings h1 1.75em/1.222 semibold
  −0.04rem, h2 1.5em (mt 2rem, mb 1rem), h3 1.25em/1.3 (mt 1.125rem,
  mb .625rem), h4 1em/1.5; lists `.5em 0 1em`, indent 1.625em, item
  `.5em 0` + `.375em` inset, markers secondary medium; inline code
  `alpha-04` (light) / `alpha-10` (dark) with inset 1 px `alpha-08` ring,
  radius 4 px, `1px .3rem`, .875em, weight 500; blockquote 24 px inset with a
  4 px `alpha-15/20` bar; hr `alpha-10`, 2em margins; tables .875em / 1.714,
  th bottom border strong, td bottom border, `10px 8px` cells; code block
  1 px border, 8 px radius, `14px 40px 14px 16px`, .875em / 1.5. Streamed
  words arrive with Codex's 500 ms ease-out reveal.
- Message (user): compact bubble, max 456 px, radius 16 px
  `superellipse(1)`, padding 8 px 12 px, text 14 px / 18 px, letter-spacing
  −.01em; group `flex-col gap-1 items-end`; actions beside the bubble
  (`grid auto / minmax(0,max-content)`, 8 px column gap), controls 2 px
  apart, timestamp 12 px tertiary, all at opacity 0 until hover/focus-within.
- Thinking / Reasoning: header = shimmer label "Thinking" / "Thought for
  12s" / "Thought", 14 px, `text/30` → primary on hover; disclosure chevron
  14 px, `text/60`, opacity 0 → 1 on hover/focus, rotates 90° when expanded
  (300 ms); no leading icon. Body padding-top 8 px, 140 px scrolling preview
  with 1 rem edge fade, `flex-col-reverse` while streaming, `text/60`
  (descendants `text/50`), headings semibold, `list-disc ps-4`, items m-0.
  The empty-streaming placeholder is a 36 px slot with the shimmer label
  "Thinking"; a streaming answer shows no trailing indicator (an
  accessible live region still announces state).
- Search: web-search activity row (new `TranscriptWebSearchRow`) — globe
  16 px `text/60`, "Searched the web" (`tertiary/90`) + " for {query}"
  (`text/40`), hover → primary, active = shimmer "Searching the web for …",
  `min-w-0 truncate`, row `flex items-center gap-2`. Rendered from
  `responseMetadata.activities` above the answer; document/tool search use
  the same row; local file searches render "Searching for {query}" /
  "Searched files".
- Activity: header row `inline-flex gap-1`, icon slot `contents text/60`
  (16 px), summary `min-w-0 flex-1 truncate` at `text 60%` (exec children
  40 %) → primary on hover; chevron as above. Group entries: container
  `16px 0`, entry `padding-top 8px`, 14 px / 20 px secondary, 12 px column
  with an 8 px gap and a 1 px `--cursor-stroke-secondary` connector at
  5.5 px (elbow 7 px wide, 8 px radius, when the group is expanded); entries
  fade/slide in over 450 ms while streaming; no inner scroll bound.
  Completed turns collapse behind the "Worked for 1m 12s" disclosure
  (14 px secondary ghost button + 14 px chevron, then a 1 px full-width
  `--cursor-stroke-secondary` divider with 4 px top padding); clicking it
  toggles the turn's activity rows. In-progress turns stay expanded.
- Source chip: wrap container `flex-wrap gap-1` with 8 px top padding;
  pill 25 px tall, `0 8px`, radius full, background `--cursor-bg-quinary`,
  text 12 px / 16 px secondary, hover `--cursor-bg-tertiary` + primary;
  16 px circular favicon box with the globe glyph; label = hostname, duotone
  tooltip (band title, card URL). Inline citation markers, when the response
  metadata produces them, use the 18 px `citation-pill` (9 px medium text,
  `--cursor-bg-tertiary`, radius 12 px, `ps-1 pe-2`).
- Actions (assistant): row `margin-top 6px; min-height 20px; gap 2px;
  translateX(-4px)`, opacity 0 → 1 on hover/focus-within; buttons 28 × 28 px,
  6 px radius, 16 px glyphs, tertiary → primary with `--cursor-bg-quaternary`
  hover. Order: Copy, reaction, Reply, More (Edit for user rows).

### 3.4 Shell refinement checklist (Codex geometry, Cursor presentation)

Applied only where a measured value deviates from Codex/Cursor and the
theme pipeline is unaffected:

1. Tooltip overrides in `desktop-controls.css` (`.ui-menu__tooltip` 4px/8px
   6px) and `workspace.css` (`.cw-navigation-tooltip` pill) are removed in
   favour of the duotone surface.
2. User bubble text 13 px / 17 px → 14 px / 18 px (Codex compact bubble).
3. Transcript activity rows 13 px / 20 px → 14 px / 20 px (`text-size-chat`).
4. Tool-group items lose the 224 px inner scroll bound and gain the Codex
   connector column.
5. Response sources move from bordered boxes to Codex pills.
6. Turn boundary spacing 28 px → 32 px; in-turn item gap 10 px margins →
   16 px gap / 4 px grouped.
7. Sidebar, titlebar, composer, menus, inputs and frame already match the
   documented Codex/Cursor values (52 px rail, 288 px sidebar, 44 px
   titlebar, 12 px surfaces with 4 px insets, 28 px inputs with 6 px corners,
   22 px composer); verified by inspection, no change.

Anything else found during the pass is listed in the completion report, not
changed silently.

## 4. Data flow

- Entries (`ConversationTranscriptEntry[]`) → `projectMinimapTurns` →
  rail items; viewport scroll/IO → current range → `aria-current`; click →
  `transcriptWindow.scrollToEntry(id, { align: "start" })` → row flash.
- Tooltips: DOM `title` → delegate state → `SandAnchoredTooltip` →
  `FloatingSurface` portal; React tooltips → `SandTooltip` → same surface.
- Codex thread: no data changes; `responseMetadata.activities` is projected
  to activity rows instead of the sources status line; turn completion is
  derived from existing `conversationActivity`/terminal outcomes to drive the
  "Worked for" disclosure.

## 5. Error handling

- Missing `IntersectionObserver`/`ResizeObserver` (tests): geometry fallback.
- Rail scroll target not mounted (virtualized): `scrollToEntry` already
  mounts and centres; the `start` alignment is applied in the same commit.
- Delegate: never throws on detached elements; cleans listeners on unmount;
  ignores elements inside `inert`/`[hidden]`.
- Tooltip portals respect `OverlayPresence` so closing dialogs drop them.

## 6. Testing (node --test, esbuild + happy-dom, matching `tests/`)

- `tests/conversation-minimap.test.mjs`: projection (titles, descriptions,
  hidden prompts, attachments), threshold, gutter gating, `aria-current`,
  click → scroll with `align: "start"`, prev/next bounds, grouping at 64.
- `tests/duotone-tooltip.test.mjs`: compact vs rich markup, delegate moves
  `title`, aria-label fallback, multi-line → rich, `aria-keyshortcuts` aside,
  Escape/blur close, React `SandTooltip` compatibility.
- `tests/codex-thread-presentation.test.mjs`: thinking row without orb and
  with Codex labels, worked-for disclosure collapses completed activity,
  web-search rows from metadata, source pill markup, user bubble metrics via
  data attributes, action row structure.
- `npm run typecheck`, `npm run frontend:build`, and the existing affected
  suites (`transcript-activity`, `conversation-summary-panel`,
  `message-copy-actions`, `chat-export`).

## 7. Files

New: `recovered/ui/duotone-tooltip.{tsx,css}`,
`recovered/ui/title-tooltip-delegate.tsx`,
`conversation/workspace/conversation-minimap-model.ts`,
`conversation/workspace/conversation-minimap.{tsx,css}`,
`conversation/workspace/transcript-web-search.tsx`,
`conversation/workspace/turn-activity-disclosure.tsx`, three test files.

Edited: `sand-floating-primitives.{tsx,css}`, `desktop-controls.css`,
`codex-workspace/{workspace.css,dot-messages.css,REFERENCE.md}`,
`conversation/workspace/{transcript.tsx,transcript-window.tsx,
transcript-tool-content.css,transcript-tool-group.tsx,
transcript-thinking-content.css,activity-disclosure.css,
response-sources.{tsx,css},user-message.css,conversation-surface.css,
streaming-message-reveal.css,context-reference-chip.css,
message-markdown-renderer.tsx,context-reference-chip.tsx}`,
`cards/transcript-card/message-action-ui.css`,
`production/ProductionRenderer.tsx` (delegate mount),
`production/codex-workspace/WorkspaceNavigation.tsx`,
`permissions/approval-decisions.tsx`.
