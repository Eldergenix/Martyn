# Codex layout with Cursor Glass presentation

Layout baseline: `/Applications/ChatGPT.app` (bundle ID `com.openai.codex`, version
`26.930.51102`), inspected read-only. Compiled renderer: `Contents/Resources/app.asar`,
under `webview/assets`. This implementation uses the Work route components.
File/PDF preview controls were refreshed against the installed `26.930.61225`
(build `13232`), also through read-only source inspection.
Chat summary sections and lists were refreshed against that same installed
build's `app-initial-69cd8dbddec5.js` (`JY/Bco`, `qso`, `tco`, `rco`) and its
local subagent and artifact summary consumers.

Appearance reference: `/Applications/Cursor.app`, version `3.24.10`, inspected
read-only. The Glass workbench files live under `Contents/Resources/app/out`:
`vs/workbench/workbench.glass.main.css`, `vs/workbench/workbench.glass.main.js`,
and `main.js`. `source/shared/codex-appearance.ts` supplies the shared presentation;
Grok's existing components continue to own agent identities, actions, and computer
panes. The transcript applies Codex's Your dot compact message geometry.

## Source mapping

- Home: `home-composer-route-6221072e0695.js` re-exports the standard Work chain
  `BMt → HMt → F9 → pMt → hMt → YAt → nMt` in `app-primary-c0280d43ce72.js`.
  The clinical `home-starter-prompts` component is a different product branch
  and is deliberately not used for Work.
- Shell: `P$r`, `ofs`, `n6o`, `XXo`, `DXo`, `cQr`, `hls`, `ANo`, and `rWo`
  in `app-initial-f9b16fbf8fc7.js`; `_PageSurfaceLayout` CSS.
- Space: `library-browse-layout-f00796aa7f25.js`, `library-page-74fd612a16e9.js`,
  `space-route-3c4bf056982b.js`, and shared browse scaffold `pNa/a9`.
- Scheduled: `automations-page-abd560996342.js`, `automation-row-5cdf5bb1a630.js`,
  `automation-detail-panel-59709a145853.js`, `sidebar-debb6bb9726d.js`.
- Plugins: `plugins-skills-tabs-79653975efac.js` (`Cs` directory),
  `team-plugins`, `card-tile-31f611fd6d0c.js`, `skills-page-grid-d846d94f087e.js`.
  The generic catalog card variant is not the Public directory tile variant.
- Projects: `projects-index-page-3d127290b4aa.js`.
- File preview header: `artifact-preview-header-b399389569c2.js`, compact
  header/title controls in `app-initial-69cd8dbddec5.js` and
  `app-shared-122c56612a72.js`; pill sizing in `app-shared-6fb15e58cd7f.css`.
- PDF links/pages: `pdf-preview-panel-f87f4b9522c3.js` and
  `pdf-preview-panel-cc39ef9f5913.css` from the refreshed build.
- Appearance: Cursor's Glass default OKLCH palette, semantic color mixes,
  material rules, and native theme selection. Cursor Dark has sidebar/editor
  `oklch(0.209 0 0)`, chrome `oklch(0.191 0 0)`, and foreground
  `oklch(0.955 0 0)`.

Main location restoration follows the installed session owner's account boundary
and selection-version guard (`OYo` and `gJo` in `app-initial-f9b16fbf8fc7.js`).
`workspace-navigation-state.ts` persists only the most recent main page/chat in
the existing account-scoped client store. Explicit navigation wins over delayed
reads. The existing roster/import owner resolves saved chat IDs before showing
them; unknown or removed destinations fall back to Home. History and right-panel
visibility are not restored, so the right panel starts closed.

Permissions Settings now consumes the same scoped policy resource and
`LocalToolPermissionSelector` as every composer. Full access always uses the
shared confirmation. The installed Codex reviewer mapping (`R_t/HTt`) keeps
`on-request` and workspace access for `guardian_subagent`; unrestricted access
and `never` belong to Full access. Praxa's current runtime does not acknowledge
that reviewer capability. Settings preserves saved rules as inactive and disables
edits until an actual reviewer is supported; saved instructions alone never
establish active automatic review.

## Geometry and assets

The Electron rail is 52px, containing 36px buttons with 8px gaps/radii. The default
340px combined left panel includes a 288px contextual sidebar. The titlebar is
44px; the contextual heading is 52px tall. Main surfaces have 12px corners and
4px right/bottom insets. Projects index uses the rail without a contextual panel.
The rail uses the native 2px scroll padding and 16px edge fade where scroll
timelines are supported. Sidebar dragging converts rendered displacement into
layout width under CSS zoom, retaining its keyboard step and persistence owner.

Text uses Cursor's system font and semantic sizes: 13px/18px base, 12px/16px
small, and 11px/14px extra small. Glass overrides the large size to 15px/24px
with -0.24px tracking. `cursor-typography.css` maps component sizes: sidebar
labels 13px/18px at weight 400, 12px/16px section labels, Home hero 22px/26px,
browse titles 20px/22px, and section titles
15px/24px. Dialog headers use Cursor's regular large text. Markdown H1–H4,
paragraphs and lists use the Cursor transcript metrics. Weights are
400/500/590/700 for normal/medium/semibold/bold.

The shell uses exact native Codex paths in `CodexIcon.tsx` and
`codex-icon-paths.ts`: Home's house, Space's stacked pages, Scheduled's clock,
Plugins' plug, and the native robot for Praxa's Agents destination. Rail glyphs
are 20px; compact toolbar and New-chat glyphs use their native 16px variants.
`TQr` uses `arrow-left-lg-light-16` for Back and mirrors it for Forward; `CQr`
switches the native sidebar/hidden-sidebar artwork with the expanded state.
Studio and Calendar retain their product destinations, using Codex's image and
calendar artwork without implying equivalent Codex pages. `CursorIcon.tsx` and
`cursor-icon-paths.ts` retain Cursor's extracted `media/cursor-icons-16.woff2`
outlines for content controls. Cursor colors, typography, and materials continue
to own the presentation. Grok agent avatars and connector brand logos retain
their own assets.

Native macOS windows use Cursor's `sidebar` vibrancy, active visual effect,
and dark `#40000000` or light `#00FFFFFF` window background. With native vibrancy,
the root stays transparent. The outer header, navigation rail, and workspace
surround raise Cursor's sidebar tint's OKLCH lightness by .04. The inner sidebar
is derived from that shell tint with .12 less lightness (twelve neutral steps darker).
Both retain 36% dark / 42% light fill.
Native material supplies the sidebar blur. Main surfaces retain 72% dark / 84% light fills.
Without native vibrancy, the root wash is 42% black / 16% white and sidebars are
opaque. Menus use 92% elevated fill and 8px blur, inputs use 10px blur,
and media controls use 16px blur. Reduced transparency, high contrast, and
platforms without native material support use opaque surfaces.

The sidebar uses Cursor 3.24.10 Glass `Sidebar.stylex.js` MenuButton styling:
8px row corners, 6% foreground hover/selected fill, and 8% keyboard highlight.
Labels use 74% foreground and icons use 66%; selection promotes both to primary.
Agent hover actions reserve label space and leave the shared material visible.
Praxa retains its row heights, navigation, agent avatars, and workspace geometry.
Pointer sidebar toggles share one animated width across the grid and titlebars:
240ms opening / 200ms closing with Cursor's ease-out-quint curve and no bounce.
The panel keeps its expanded content width while clipping and subtly fading;
closed content becomes inert immediately and visually hidden after the exit.
Rapid toggles reverse from the current width. Keyboard toggles, resizing, route
changes, and reduced-motion preferences remain immediate. Pending resize state
is committed before a toggle, and focus returns to the toggle when closing.
The whole titlebar uses the sidebar material, including the native traffic-light
and sidebar-control area. The 4px bottom frame follows the sidebar/main boundary
during resizing; the right frame uses the main surface fill.

The standard Work Home has a 42rem composer wrapper, its top anchor at 42svh
minus the shell offset, and an action bar beneath the composer. Home, main chat,
and Side Chat share the Work composer geometry: 22px corners, 14px/20px text,
a 44px minimum editor, 12px horizontal text inset, and a 4px input/footer gap.
Attachments use 8px/8px/6px insets and replace the empty editor's 14px top inset.
Normal controls are 28px with the native 16px send, stop, microphone, and regular
Add context glyphs. Cursor materials and background remain the presentation
owner. The named footer container collapses the permission label at the native
475px Electron breakpoint while retaining its glyph and accessible description.
Plugin tiles use 36px icons, 8px padding, and a two-column container breakpoint
of 581px. Shared browse headers retain the 16px top inset and 60px rows, but sit
outside scrolling content. Their transparent background cannot overlap rows.

`dot-messages.css` applies Your dot's 456px maximum message frame, fit-content
bubbles, 16px superellipse corners and 8px/12px padding. User messages align
right; their icon actions occupy a single horizontal track beside the prompt,
with an 8px gap. The body shrinks and wraps in narrow side chats while the
controls retain their width. Assistant messages align left. Speaker groups use 4px/32px spacing.
Adjacent assistant prose shares a bubble; code, tables and images render as
separate blocks with 12px gaps, retaining the existing interactive renderers.
Long user inputs follow installed collapsible-user-message-content-aa312a76b878:
twenty measured lines with a one-pixel tolerance, reserving the final line for
the ellipsis. A crossing code block remains whole, with scaled rectangles
converted back to layout pixels. The text and toggle have the native 4px gap
plus 6px toggle margin, and use the shared Codex disclosure glyph. Intersection
visibility removes clipped targets from keyboard and accessibility navigation:
links need any visible area, while controls need their complete surface.
The fallback observes both axes and nested scrolling. Expansion restores
original accessibility attributes, keeps independently inert targets intact,
and rejects callbacks from the previous clip owner.

The conversation identity and right workspace tabs now share the 44px shell
header. Chat titles rename inline with Enter to save and Escape to cancel; the
action menu connects pin, side chat, search, export, agent settings, and the
existing account actions. Project and parent-agent buttons use actual ownership.
The list-circle summary control uses a 300px popover below 1096px of main-pane
width, a pinned card with 308px reserved space below 1536px, and a gutter card
on wider panes. It lists current-chat outputs and reported subagents, opens
real file previews/activity readers, and fetches older outputs only on request.
Outputs and subagents share the native summary list: six initial rows, 50-row
reveals, and one text-only count/Show less control. When another saved page
exists, that control requests it only when fewer than 50 loaded rows remain
hidden. Loading disables the same control; failed pages retain existing outputs
and a retry for the exact failed cursor. Concealment and account/session
incarnation changes reject late page results even if a display scope is reused.
The artifact list retains its native 448px local scroll bound and 8px outset.
Summary headers use native 28px height, 20px/14px insets,
2px bottom padding, and a 2px content offset; rows use the native 4px sibling
gap and retain the 18px leading slot with its 8px end margin. Cursor colors,
font family and the existing surrounding glass material remain in use.
Long summary labels share the native measured fade and hover-only scrolling:
350ms initial hold, 2em/s travel, one accessible text copy, and stop at the end.
Reduced-motion preferences keep the full label static. Image outputs share the
Files reader through an 18px cropped preview; compact rows omit file sizes.
Reads wait for intersection and retire when the summary, section, host, exact
artifact metadata, or account/session owner changes. Other output rows keep
their file glyphs and never request image media.
The contextual sidebar remains four 0.01 OKLCH lightness steps above the page,
with 10% less fill opacity and the same 8px blur; its top-left and bottom-left corners
remain 12px while the shared page seam stays square.

The bottom-left profile menu follows Codex's 228px rail popup, 16px corners,
4px gutter, 13px rows, separators, and bottom-aligned Help flyout. Identity,
usage, settings, feedback, about, and login/logout retain their existing owners.
Right-panel tabs support keyboard navigation, middle-click close, inline rename,
drag reorder, close-other/close-right actions, hide, resizing, and split/full view.
Tab and rename icons use the native 16px slot with 13px labels. Resize retains
its captured pointer and settles the final release coordinate after movement
before choosing collapse or full view. Cancellation keeps the last live width.
Tab context actions move content between the left and right panes, activating the
selected content and keeping existing views mounted. Clearing a custom tab title
restores its source title. The plus follows the tab strip; fullscreen and hide stay
at the far end of the header.
Repeated pointer closes retain the measured tab width and scrolling space until
the pointer leaves the native close band. Pointer re-entry cancels its 300ms
release; cancellation, keyboard use and concealment clear it. Tab navigation
respects handled keys and avoids activating the already focused endpoint.
Delete restores focus only to connected controls outside inert content.
The primary plus action opens Browser; its context menu, ArrowDown/ArrowUp,
Context Menu key, or Shift-F10 exposes other supported tab kinds. Mac Control-click
opens that menu without creating Browser. Native launcher glyphs use 16px canvases,
6px row gaps and 16px menu corners with the existing Cursor font and material.
The menu supports typeahead, bounded arrow navigation, contained Tab focus,
outside-focus dismissal and Escape restoration to its actual trigger or tab.
Native tab tear-off/new windows, repository editors
and terminals, Codex cloud Pages/Spaces creation, and Codex account-specific
plans/workspaces remain unavailable through the existing backend.

Pages provide a shared Insights tab for Home, Space, Studio, Calendar, Scheduled,
Plugins, Agents, the agent network and Profile. The right panel starts closed;
page navigation prepares its content without opening it. User controls and
explicit workspace actions own panel visibility. Each page portals
details from its own current state and callbacks into an account-scoped host;
page/account changes release earlier content. Explicit workspace tabs remain
available, and chat retains its existing artifact and activity readers.
Calendar shows selected-day events, notes, exact simultaneous busy intervals and
remaining gaps from visible calendars. Selecting open time rechecks the current
gap and opens a reviewable event draft of 30–60 minutes, bounded by that gap and
local midnight. The draft uses a visible calendar and retains exact instants
through daylight-saving folds; nothing is saved until the user chooses Save.
Space links files to their source chats; Scheduled
shows saved schedules and reported run history; Studio surfaces campaign media,
posts needing review and provider setup. Home and Agents prioritize reported
activity, while Plugins and Profile expose relevant setup and account details.
Derived guidance is labeled separately from reported activity. Missing data
does not become invented agent notes, availability, usage or next-run times.

## Local behavior

Saved command approvals use the native Terminal identity and stacked title,
shared 20px card corners (25px with native superellipse support), 16px
header/footer insets, and 28px pill decisions. Their plain
public command preview has a 12px outer inset, 8px body padding and width-sensitive
three-rendered-line Expand/Collapse under a 320px scroll bound. Exact saved bytes
and copy remain inside Details. Enter/Escape apply only within the focused current
card; Enter preserves focused controls and reveals private actions before approval.
Closing the review, expiry, disconnection and uncertain results keep decisions
fenced. No session, command-rule or Full access grant is invented by these cards.
Permission Learn more links open the real Permissions settings after closing the
local menu/confirmation. The separate page loader uses Codex's native 28px icon-lg
render size; agent thinking retains the Praxa mobile orb.
The Full access confirmation uses the native 0.5px outer ring with Cursor's
material and shadow. Its initial focus enters the real Learn more button when
available, with Cancel as the fallback; neither focus nor help grants access.
The permission selector keeps its native glyph during policy refresh and shimmers
the label. Pointer entry focuses the menu surface; keyboard entry focuses the
first or last available option once. Refresh preserves focus, and choices require
the exact rendered ready policy receipt. Full access keeps its explicit
confirmation; unavailable automatic review never creates a broader grant.
The trigger, menu and title use the native Electron 13px text and 430 UI weight,
with 12px secondary copy. The exact native 16px selected check is shared through
the icon registry; idle menu glyphs brighten only for enabled hovered/focused rows.

Local prompts, unavailable transcript requests and Auto-review cards use the same
card body, command inset, identities and decision controls. Exact local action
strings distinguish commands, terminal input and file operations; unknown actions
retain a neutral Permissions identity. Raw action/target values and their copy
remain in review details. The host's `allowed` one-time receipt and optional
description survive projection. Shared Reason rows retain supplied text and
autolink HTTP(S) through the actual transcript or dock external-link handler.
Auto-review exposes Always allow only for a real proposed rule or an existing
Always submission/retry, retaining its original rule and uncertain-result guards.
Actual broader local settings and proposed Auto-review rules share Codex's joined
28px approval button and immediate-action Approval options menu. The primary
label stays unchanged; the first menu row performs its actual once action. Local
Always/Never descriptions identify their all-agents Settings scope rather than
implying a command or session grant. The bottom-end menu uses a 1px offset and
6px collision inset, 4px gutter, 16px corners (20px with native superellipse),
13px menu text, native 4px pill-content gaps, and the exact native chevron and information glyphs. Pointer
opening focuses the menu surface; keyboard opening enters its first enabled
row. Navigation does not wrap, Tab stays contained, and Space extends active
typeahead. Escape closes the menu before denying a request and ignores IME,
held activation keys, editors and other visible menus/dialogs. The menu closes
when its account generation, request, bound action, proposed rule or capabilities
change, including rules with identical redacted text; detached choices cannot
dispatch. The actual installed ACi/f7 approval consumer disables window-blur
dismissal: blur preserves the same menu and pending request without moving
focus. Escape, outside focus/pointer and owner replacement still end its lease.
Private intent values stay outside DOM identity attributes. Action
focus stays on the exact pending card, while late
receipts preserve focus in other editors.
Pending approval headings announce the actual decision question atomically;
command previews, reasons and copy feedback retain their separate owners.
Expand/Collapse uses the installed Xr ghost-button tertiary text treatment.
The native approval-card breakpoint remains 28rem: narrow cards stack their
decision controls and suppress shortcut badges. Review-detail Copy reuses the
shared exact-source action owner, suppressing another clipboard write during
its two-second success receipt and fencing source changes and disposal.
Installed review details do not expose a comparable Copy control, so their
additional detail-copy presentation remains the existing Cursor treatment.
Submitting, confirmed and unavailable headings use one polite status owner.
Activity disclosure hover/focus raises both static and shimmer text contrast
without changing the actual action state or mobile thinking orb.
Tool titles use the shared cadenced animation only for unfinished invocations
in their visible, connected, running reader and current native prompt. Parallel
calls retain their own animation; completed calls with pending external outcomes
stay static. Hidden side chats pause reasoning and resume the same unfinished
owner when reopened.
Collapsed tool rows omit exact completed, failed or cancelled boilerplate only
when it matches the displayed terminal state. Each row keeps its status once,
while approval, device, provider, pending and uncertain-operation details remain
visible. Failure codes and multiline summaries stay intact, and the original
summary remains available through the disclosure. Main chat and the parent or
subagent activity reader share the same state-matched preview rules.
Running invocation details open automatically, matching the installed
`ToolActivityDisclosure` live branch. Each reader retains separate live-collapse
and settled-expansion choices, scoped to its current chat or child. Completing
the invocation returns to its settled choice without carrying a live toggle
across phases. Explicit navigation to an attention detail still opens it.
Active reasoning automatically shows its authored body in the native 140px
scrolling preview, hides it while reconnecting, and becomes a collapsed
disclosure when settled. Summary titles are stripped for display. Completed
reasoning uses its supplied duration without a repeated title, bulb or elapsed
ticker. Both message owners share icon-only Copy and native copy/check glyphs.
The sent-user Copy/Edit consumer applies Electron's 18px glyph override in
28px controls, with 6px corners (7.5px under superellipse support); assistant
Copy retains its 16px glyph and nominal 26px control. Feedback remains two seconds
for assistant messages and 1.5 seconds for user messages, with duplicate-click
protection and exact-source asynchronous settlement. More uses the native
16px optical ellipsis through the shared icon registry. User
actions share one horizontal row with their bubble; response footers use the native 6px top spacing
and reveal on hover or focus. Sent context chips keep their native layout-specific
limits: browser labels can use the row width, while selection labels retain their
256px text cap. The collapsed user-message control uses the native 14px chevron.

Sent-message Edit uses the installed `Mt` pencil glyph and shared inline
`SentMessageEditor`, including the existing URL editor, context suggestions and
Send-key preferences. Cancel restores the current Edit control; submission
awaits actual host admission and retains the exact draft after rejection.
The editor checks the saved rich document against its real schema before
offering Edit. Unsupported tables, marks or identity attributes stay intact in
the sent message. A lossy Plain Text preference change retains the edit draft
and disables Send until the supported mode returns.

Main and side chats use `getUserMessageEditState` and `editUserMessage` for the
latest settled, account-owned local OpenAI turn. The host preserves original
rows and selects a new branch from an immutable pre-turn context. Tool,
approval, learning, browser, group, attachment, reply and fork turns remain
unavailable, as do shared Praxa and native/CLI providers without an edit
contract. Host history/input versions retire stale drafts; retries retain the
same nonce for the same exact input. Complete branch snapshots retire cached
older pages and initial-page requests. Source-derived visuals and focused
interaction checks do not establish native rendered or connected-provider parity.

Message action popovers own their keyboard events and preserve descendant
handlers, text composition, and modified keys. Menus use vertical navigation,
typeahead, and one tab stop; reaction controls retain their dialog tab order.
Outside focus and pointer dismissal close the popup without reclaiming focus.

Expanded shell results share the native embedded command/output structure:
two-line command preview with click or keyboard expansion, separate guarded
14px copy controls, a 144px reverse-scroll output viewport, and a footer driven
by the supplied optional exit code. Summaries cannot hide output and file diffs
render once. The `No output` placeholder is never copied as runtime output.
Reasoning previews use their own scroll-position edge fade. Approval previews
retain focus in the surviving scroll region only when their focused expander
disappears after wrapping or a command change.

Shell commands and output share a safe ANSI text renderer. Named colors resolve
through Cursor's semantic palette; resets, the native last active decoration,
carriage-return progress and backspace cleanup affect display only. Clipboard
actions retain the original output and normalized command. Unrecognized terminal
text cannot become HTML or actionable links, and unsupported extended colors
follow the shipped Codex leaf's inherited presentation.

Activity bodies animate measured height and opacity with Codex's 300ms
`cubic-bezier(.19,1,.22,1)` transition, retargeting as streamed content changes.
The clicked header stays anchored in its own reader for the native 350ms window;
scroll, touch, pointer or keyboard input releases it. A replaced or removed
reader cannot inherit an earlier header's correction. Summary children use the
native 6px gap, with 4px between the summary, accessory and disclosure chevron.
Status accessories reserve their width outside the clipped, nowrap summary in
both transcript and outline readers. Hover emphasis applies only to summary
text. Active thinking labels
keep their static shimmer styling when reduced motion disables the sweep.
Collapsed tool content remains mounted but inert; hidden or paused reasoning
is removed immediately while its outer body collapses. Reduced motion disables
the transition. Focus removed with a reasoning body returns to its own disclosure
only when that reader still owns focus.

Paused or inactive thinking retains the mobile orb's full-presence settled pose
at 2.4 seconds and resumes from its existing origin. Only actual completion
starts the 320ms out-quadratic exit. Visible orbs share one GPU context and frame
clock; context recovery rebuilds resources on that same canvas, and a failed
recovery retains the still software pose. Desktop glyphs use the mobile compact
0.55 scale; the mobile main thinking row uses scale 1. Source comparison and a
mounted lifecycle check do not establish rendered pixel parity.

Streamed Markdown fades linked label words on the same retained timeline as
plain text. Bullets and read-only task checkboxes share their first word's key
and delay without introducing another segment; quote, rule, list-item and table
row entrances use the same native fade curve. Historical and sent-user content
does not acquire a streaming animation. Reduced motion settles received words
so returning to animation does not replay them. These paths use the refreshed
26.930.61225 native token and decoration owners; optional adaptive buffering is
separate from the existing standard reveal cadence.

Sent reference chips reuse the shared tooltip leaf. Browser snapshots are
keyboard-focusable groups with their title and URL; they retain their context
owner and cannot become plugin installs or external link actions. Tooltip
descriptions have per-reader IDs, appear immediately on keyboard focus and
after the native 200ms hover delay, and dismiss on blur, Escape, activation,
context menu or window blur. Delayed content cannot publish under a replaced,
hidden or disconnected trigger. The simple tooltip leaf no longer adds menu
expansion semantics or toggles itself open after its owner's click action.
App and plugin labels remain atomic as in native nKc; HTTP labels use the
streamed text renderer. Cursor tooltip materials are preserved, with native
reference body padding and line wrapping.

Composer reference clicks now use the same account-scoped navigation resolver
as sent chips across Home, main chat, side chat and message editing. This follows
the installed `sLc/lLc` completed-click dispatch and the real primary `$s/fTc`
and Work `tCt/Ne` consumers. Scoped plugin/legacy app references open their
existing details; canonical connected-account chips open their exact account
reader in the original canonical chat, including from Home and copied messages.
This read never falls back to the displayed chat or silently selects an account.
The reader rejects a mismatched conversation snapshot and matches account ID
and toolkit together. It shows current status, selection and reported scopes;
changed revisions are described without rewriting the saved reference. Missing
accounts never fall back to another account for the same service. Managing
accounts retains the existing explicit selection and OAuth actions and guards.
Issued local Page/file references open their existing readers. Saved
foreign paths and unknown references keep their identity without acquiring a
local capability. Generic chip atoms use the installed non-selectable node
contract, so a completed click reaches navigation instead of becoming a node
selection. Authored text remains selectable; chip spans do not acquire the link
popover's Enter/Space semantics. Dispatch reads the real schema node and
rechecks its account incarnation, reader, exact reference and clear generation
before opening. Repeated clicks share the pending navigation, and retiring the
reference removes only its pending presentation. Navigation never sends, clears
or rewrites the draft, grants access, or approves an action.

Subagent readers keep actual running state independent of connection and
visibility. Unfinished reasoning pauses on disconnect or concealment and resumes
without being labeled completed. Genuine hidden user prompts preserve their
native turn boundaries but produce no transcript rows, spacing or Find matches.
Summary rows use the same seeded 14px identity glyphs as the subagent pane.
Their working metadata uses the separate native continuous 2-second shimmer
with 13px text; thinking labels retain their existing cadence and the Praxa orb.
Hidden or disconnected summaries pause animation without changing reported status.
Completed subagents remain expanded for the native 30-second auto-collapse
delay. New activity restores the saved expansion; any section interaction
cancels automatic collapse for that conversation section. The transient phase
survives popup remounts within its exact account/session owner. A manual collapse
or expansion retains its own preference independently of completion status.
Subagent overview groups use native Active4/Done10 limits and the retained
Show more/Show less control. Collapsing one group keeps the other group's state
and the pagination button's focus without requesting another transcript read.
The overview also renders the exact child's reported activity or terminal result
through the shared Markdown plain-text projection, with the native 60-character
single-line preview. Host metadata is bounded to 512 characters and never adds
the full hidden dispatch prompt. Genuine settlement supplies completion times;
pending steers and stop requests do not. Redispatch clears the preceding result
and time. Completion labels use installed KQ/woo compact calendar units (minutes,
hours, days, weeks, months and years) beside the row title. The overview shares
one clock and pauses it while selected, hidden or disconnected. Summary and
subagent panes share a scoped parent roster owner backed by the existing
getSubagents read and subagents lifecycle events. A visible running roster
refreshes its actual status every two seconds; hidden or disconnected panes
release polling. Account changes and released readers fence late replies, and
new lifecycle events take priority over older reads. Only the selected child's
transcript is retained. This source comparison uses installed
26.930.61225 subagent-panel-d27c2c58ea7d and its local panel consumer.
An unsupported native Praxa method now returns an explicit capability failure,
which the renderer distinguishes from a retryable transport/read failure.
The production client's CoordinatorCallError and recovered client's SourceFailure
share that explicit classification without replacing either client's error contract.
Summary and side-panel roster feedback share that classification. A missing
native subagent capability appears as unavailable for the chat, rather than an
empty successful roster or an endless retry. Transient failures retain actual
reported children and keep the exact retry control while it is loading.
Unsupported reads pause polling and remain scoped to their owner across popup
reopening; a real roster event, reconnection, or owner reset can recheck them.
The installed Praxa SDK 0.1.0 exposes no authoritative temporary-child hierarchy
or child transcript addressing. Server research helpers can exist, but native
child rows require that scoped API/SDK contract; room peers and agent-authored
tool text cannot supply it.

Source Go to line uses the native compact floating control. Outside dismissal
and blur retain the live preview; Enter commits it, while Escape and Close restore
the prior range and scroll. Deferred blur belongs to its exact navigation owner.
Wrapping is a shared boolean formatting preference across file preview remounts;
file content, provider scope and read-only source ownership remain separate.
Plain transcript streaming retains the artifact projection and its file providers.
Legacy artifact reads check current chat membership and file metadata again when
they settle; another chat's same path cannot supply a retained file read.
The preview toolbar uses 32px header controls, 28px grouped text controls, 16px
glyphs, and the native Download tray. Copy feedback follows the shared 2-second
receipt. Reads and independent action states belong to the exact provider, file
metadata, and reload revision, so earlier work cannot paint under a new preview.
Source-chat and original-URL controls appear only with their actual callbacks.
Artifact rows share the preview action handler and native 16px copy, loading and
download glyphs. Copy and download retain independent requests under the exact
artifact/account/provider owner, with the shared two-second success feedback.

Tables reuse the guarded message copy action, keeping the native glyph and label
while pending and suppressing repeat writes during the two-second check. Copy
retains the clicked source and structured reference payload. Their 36px actions
and expanded preview use native spacing, scaled 16px corners and 8px sticky
gutters. Opening the preview clears selection and focuses its Close control;
copying leaves selection intact. The shared table keeps its layout and font scale
inside file and chat prose, with its scroller owning horizontal overflow.

Image previews place the percentage menu in the existing file header, with a
separate Zoom to fit mode. Fit follows the viewport and never enlarges the
original image; manual zoom retains its absolute size between 10% and 400%.
Ctrl-wheel and two-finger zoom preserve the pointed image location, while drag
panning operates only on overflowing content. The native header location belongs
to its supported unified-viewer branch; source inspection does not establish the
installed account's feature flag.
Each workspace file tab retains its manual image percentage across tab switches
and preview reloads; null remains responsive Zoom to fit. Restored manual zoom
centers once after the image dimensions arrive. Preference writes preserve the
media read owner, and gestures keep their live anchor across shell updates.
Closed or replaced tabs and obsolete account/file readers reject earlier writes.
Closing a tab discards its choice; zoom is not persisted across app restarts.

PDF previews use the native continuous-page layout and initially collapsed,
hover/focus table-of-contents rail, with real thumbnail navigation and docking.
The header owns percentage zoom and Zoom to fit. Percentage uses PDF points
at 96/72 CSS pixels; fit uses 24px side insets and stops at 100%. Ctrl-wheel
keeps its current page point in place. Offscreen pages and thumbnails load
lazily, and canceled raster/text work cannot paint under a newer document.
Pages use square borders and clipped contents. The shipped PDF.js annotation
renderer supplies actual link hit areas above selectable text. HTTP/HTTPS links
use the existing owned desktop action, including single-flight handling and
visible failures; unsupported protocols remain disabled. Numeric destinations,
named destinations and cached/uncached PDF page references navigate the same
continuous reader and saved tab position. A later scroll, hidden preview or
replacement document retires pending navigation. Zoom retains the link layer
and scales its page coordinates without fetching annotations again. Detached
annotation results cannot attach to a new page or document owner.
This link layer does not expose form, comment or embedded-script actions.
Codex's page-level click/Enter source navigation is conditional on a real LaTeX
source callback; ordinary PDF pages do not imply that capability.
Each PDF tab retains its last page for preview reloads. The saved page restores
once after the viewport and page layout arrive, clamped to the document range.
Thumbnail and visible-page updates save position through the current preview
owner without rereading or reparsing the file. Inactive tabs remain mounted;
hidden or zero-size observers keep their saved page and pending restoration.
Closing a tab discards its page position, with no persistence across app restarts.

File preview headers keep a single 12px/20px filename beside their 16px glyph,
bounded to 168px, with 32px pill action controls and 6px action gaps. Useful
type/size details remain in the existing location row. Source-chat, original URL
and reload remain local callback-backed actions; native conditional folder,
GitHub, annotation and source controls are not inferred from generic file data.
These source-derived geometry changes do not establish rendered pixel parity.

`ProductionRenderer` retains the existing account, chat, draft, submission, and
connector controllers. Home sends text and staged attachments through the same
send journal, including rich references.

Composer URLs retain their saved href and label, with a separate 16px icon
that never enters authored text. Exact catalog identities supply connector
logos; other URLs use the shipped globe. The shared native-style link popover
opens by click or focused Enter/Space, edits only that DOM occurrence, and
supports text, URL and removal with absolute HTTP/HTTPS/mailto validation.
Open link uses the existing desktop callback. Chat, clear and permission
changes retire retained controls and late results; link controls cannot submit
the enclosing composer. Installed `QIc` / `sLc` / `VSi` and Popper's
`referenceHidden` keep edits when an anchor leaves its clipping ancestors:
the surface hides on either axis, then returns with the same draft. Client
bounds retain borders, scrollbars and rendered scale. Resize observation keeps
the anchor, editor, popup and ancestor geometry current; closing releases the
observation lease. Save restores the mounted link, or its editor when replaced.
The segmented action bar uses native 10px corners, scaled to 12.5px with the
installed Electron superellipse support rule.
Clipboard HTML cannot grant a source identity.

Ordinary message links reuse the shared 200ms URL tooltip, with immediate
keyboard focus details and the saved destination independent of an authored
title. Native `pUc` / `Cjn` provide the reference for that description and
middle-click activation. Primary and middle clicks use the existing desktop
callback once while its open is pending; replacement links or callbacks retire
earlier results. Without that callback the actual browser anchor remains usable.
Context chips, transcript and file prose share native `InlineMentionFocusRing`: the 2px ring
follows the inline label, with the native 6px medium radius (7.5px under the
desktop corner-scale branch) and Cursor's focus color.

Button-backed context references follow native `AUc` Space release activation
and preserve selected text on pointer clicks. Blur, composition, modified
release, lost activation and exact target replacement cancel a held Space press;
Enter remains immediate through the current reference's actual callback.

Main chat clears its exact captured draft at journal handoff and immediately
projects the full user message with a pending delivery state. Side Chat uses
the same composer feedback and clears before context preparation, attachment
commit or admission; its local row remains until the exact transcript echo.
The Send control shows Sending while admission is pending. Receipts never
clear newer typing. Known preparation failures can recover the original draft;
unconfirmed delivery stays on the original row for checking without replay.
Home clears the submitted text and shows the full captured user message through
the shared transcript while the real chat is being created, restoring the draft
if creation fails. The actual journal receives it before the new chat is selected;
empty history refreshes retain exact outstanding journal IDs until their canonical
nonce echo. Branch replacements do not carry those optimistic rows. Rich references,
replies and attachment metadata remain with the captured submission, including
queued-send cancellation.

The native SDK receives its supported plain-text body. Native app references
also carry structured connector account IDs, toolkits and revisions from the
canonical account inventory. Main and side chat use that same inventory for
both `@` and context insertion, including the account label and shared app logo.
These references stay bound to the originating chat through copy and paste;
legacy, changed or foreign-chat references must be re-added before sending.
The sender checks per-message binding support before the first POST. The API
admits the exact owned account revision and keeps that immutable choice with
the submission, without changing the chat's account selection. Existing receipts
recover their original choice instead of selecting a current default account.
Account grants, privacy and approval requirements still apply at execution.
This path requires the matching API and database support; unsupported services
reject the reference locally before sending.

Original editor documents
are retained privately before the first admission and restored only for the exact
confirmed native message, matching account, API, product, conversation, agent,
original nonce and body. Reopening preserves new sent app chips and formatting;
legacy messages whose editor document was discarded and sends from another device
remain plain. These presentation records do not grant connector permissions or
create native edit/approval capabilities.

The shared `@` menu searches real chats,
agents, files, skills, and authenticated apps, with grouped results,
query filtering, category tabs where data is supported, and keyboard selection.
The composer `+` uses the same picker through synthetic activation, following
Codex's `Got/Uot` context actions: Files and folders, Attach appshot, then the
available account context sections. Home, main chat and side chat share the
implementation. Typing filters the picker, Enter inserts the selected reference,
Tab opens source submenus, and Escape dismisses it. Lookups with no selectable
row, including empty, loading, failed and disabled-only states, yield Enter and
result-navigation keys to the editor. A typed `@` with no selected row keeps the
configured Enter-to-send behavior. Pressing a row
preserves editor focus; the completed click selects once. Right clicks and
cancelled presses cannot insert references or run context actions. Outside
clicks close the synthetic picker without adding a literal `@` to the draft.
Native file/folder selection stages bounded
files within the existing six-attachment limit; appshots require explicit
screen/window selection and the operating system's capture permission. This
local appshot is an image attachment; Codex's foreground-app accessibility text
and remote-host file picker are not available through this backend.
The native route uses canonical connected accounts; the local OpenAI route
retains its Composio/MCP app source and expands selected references through account-scoped providers
with bounded context; raw reference paths are never read. Unsupported Codex
cloud People/Pages directories are not presented as working local capabilities.
Space indexes real chat attachments and opens their source entries.
Projects adapt persisted account-scoped sidebar sections. Plugins preserve the
Composio catalog, connections, account controls, tools, and private skills. The
contextual sidebars use the same page state as the main views.

Scheduled editing, history, and manual runs use the existing routine controller.
Automatic firing still requires a scheduler backend; this UI does not activate
one. Codex cloud Pages editors, shared Spaces, repository/worktree projects, and
catalog category/recommendation data are not supplied by Grok Bot's backend.

Compiled Codex application modules and account data are not runtime dependencies.
Source parity does not prove pixel parity: computer-use access to the reference
Codex window is blocked, and account-specific feature-flag branches cannot be
inferred from the binary alone. Rendered reference screenshots are still needed
for a literal pixel comparison.

## Terminal chat observation recovery

The installed Codex `A1` projector distinguishes retrying stream errors from
terminal errors while retaining the accumulated transcript. Its `Jj` unavailable
consumer offers an outline Retry through the same conversation's resume hook.
The centered `sKr`/`jqt` unavailable-task notice is conditional, rather than the
selected subagent's universal read-error surface.
Exact installed source, hashes and offsets are recorded in
`praxa-native-transcript-recovery-20261008-qp5avfr2`.

The selected child `F` renders the shared `Hj`/`Oj` transcript. `Oj` preserves
received entries and uses a compact “Couldn't load messages” callout with Retry.
Its `qR` surface has 8px block/12px leading/8px trailing padding, 12px row gaps,
a 20px radius (25px with native superellipse support), and a .5px Electron ring.
Actions have 8px gaps and a leading separator with 12px padding; at container
widths up to 400px they wrap below the message with an 8px row gap/top inset. Retry is a
24px pill with 2px/8px padding and 13px/18px text. The shared Praxa notice uses
this geometry with the existing Cursor palette; centered task presentation is
explicit opt-in. Exact installed consumers/CSS and hashes are recorded in
`praxa-native-subagent-inspector-20261008-hedf8vmi`.

Praxa's installed Flue 2.0.8 SDK retains its last authorized snapshot and stops
after three consecutive 401/403 observation failures. `connecting` remains
Reconnecting; terminal `error`/`closed` projects a typed connection notice into
the existing transcript. Safe status/code classification selects fixed account,
permission, Computer, or connection guidance without exposing provider prose.
The shared notice and status projection serve the main, side and selected child chats. Retry
forces an existing same-chat read even when a history page has already loaded;
Computer details opens the existing panel only after an explicit click.

The typed notice persists while the native SDK is loading/connecting after a
terminal failure. Its retrying flag disables Retry until a current receipt
reports availability or terminal failure again; a cached read is not recovery.
Outline polling suspends on read failure or retained connection notices, and
resumes only after current successful data removes the failure. Retained
provider errors remain visible while an explicit read is pending. Reopening a
failed reader or receiving a transport announcement does not reset a known
terminal SDK retry budget. Injected read/navigation recovery also works in a
read-only child; editing, stopping, admission and parent approvals keep their
separate owners.

Connection failure preserves unfinished response/reasoning flags, pauses only
the affected agent's presentation, and carries no turn outcome or action identity. Existing admission,
approval, receipt reconciliation, account fences and runtime authority continue
to apply. Recovery never resubmits or cancels work. This local UI does not repair
a deployed `computer_generation_fenced` rejection or establish recovered access.

## Run locally

```sh
npm run start:praxa-ui
```

Builds the renderer and the affected main/preload/coordinator entry points, then opens the
standard local Electron development runtime. It reuses the installed Grok Bot
Praxa app's environment/profile and runtime helpers. The installed app bundle
is read-only; this does not package or deploy the app. `--installed-runtime`
retains the older renderer-only launch, which cannot activate source changes to
native materials or OpenAI reference expansion. `--skip-build --skip-native-build` reopens existing preview
outputs. The standard packaging entry uses the editable renderer; the separate
fidelity build retains the original reference renderer.

The shared appearance is also bundled into the primary preload. Rebuild the
native preview after changing it; use `--skip-native-build` only when those
inputs are unchanged.

## Codex thread parity, chat minimap and duotone tooltips (26.1007)

Source: `/Applications/ChatGPT.app` 26.1007.21159 (`webview/assets` in `app.asar`), read-only:
`thread-user-message-navigation-rail-298707f5eb6d.js` + `floating-navigation-rail-layout-17bd6c59412b.css`
(rail), `sites-end-resource-61eec7d61437.js` (`qT` reasoning, `UD` web search, `aC` exec rows, `jO`
activity units), `app-primary-5433e23a397e.js` (`BJe`/`qJe`/`UJe`/`FJe` activity header, row, body,
chevron), `user-message-c95832d5d2e5.js`, `collapsed-turn-disclosure-93774e31d26d.js`, the
`app-shared-9a94b907ed47.css` modules (`_Tooltip_`, `_ExpandedEntry*`, `_SourceItem_`,
`_cadencedShimmer*`, `_MarkdownRoot_`, `_compactMessageBubble_`) and `markdown-9f1e6043ad02.css`.
Design spec: `docs/superpowers/specs/2026-10-10-codex-thread-minimap-duotone-tooltip-design.md`.

Tokens stay Cursor's: Codex text alphas become `color-mix(in srgb, var(--cursor-text-primary) N%, transparent)`
(30/40/50/60), `--color-border` is `--cursor-stroke-secondary`, `alpha-04/08` are `--cursor-bg-quinary` /
`--cursor-bg-tertiary`, and the compact user bubble (#f3f3f3 / #414141) is `--cursor-base` at 5% light /
14% dark (`--codex-user-bubble`). `--codex-chat-font-size` keeps its Appearance override. The thread uses
Codex's 16px item gap, 4px grouped gap, 32px turn gap, 14px/1.625 Markdown metrics, the 456px compact
bubble at 14px/18px, and the `_MarkdownContent_` heading, list, inline-code, blockquote, table and code
block rules (`dot-messages.css`).

Reasoning rows are Codex's shimmer label ("Thinking", "Thought for 12s") at text/30 with the `FJe` chevron
led by the Praxa orb (restored at the owner's request after the parity pass); the authored body streams in
the 8.75rem flush preview. The empty streaming answer and the streaming footer keep the original orb
indicators ("Responding…"). Finished turns collapse their
reasoning and tool rows behind "Worked for {time}" (`turn-activity-disclosure.tsx`); running, unanswered
or failed turns stay expanded. Tool groups expand into Codex's 12px connector column (no inner scroll
bound). Web/document/tool search activities render above the answer (`transcript-web-search.tsx`,
"Searched the web for {query}"; the query reaches the thread through `ResponseActivity.label`), and
sources are Codex 25px pills with a bundled-glyph favicon box (no remote favicon fetch).

The rail (`conversation-minimap.tsx`) portals into the thread stage 16px from its left edge, vertically
centred, from four prompts and only with a 48px gutter beside the 736px column: 36×10px buttons, 26×2px
markers resting at 6px (scaleX .2308) with Codex's .16s spring and the .7/.4/.2 neighbour falloff,
`aria-current` from an IntersectionObserver with Codex's -16px top margin (row geometry without it),
scrubbing with pointer capture, start-aligned navigation (`scrollToEntry(id, { align: "start" })`) with
the 1s text/14% → 5% bubble flash, Notra's previous/next chevrons, and a duotone preview card. The preview's band is the prompt's first line and its card the turn's first reply clamped to three lines; a press navigates once (the captured trailing click is consumed) and a windowed target row flashes once it mounts. Native-title tooltips adopt React label rewrites, close only when their own scroll container scrolls, and yield to React-managed triggers.

Tooltips: `SandTooltip` and the document-level `TitleTooltipDelegate` render Notra's duotone surface
(`duotone-tooltip.tsx`): a muted band (title + aside) tucked 20px behind a glass card (description);
labels alone render compact with the band as a lip. Native `title` attributes are moved to
`data-tooltip-title` on first contact (an icon-only control keeps the text as `aria-label`);
`data-tooltip-aside`, `data-tooltip-description` and `aria-keyshortcuts` (platform glyphs) enrich the band
and card; `data-tooltip="off"` and React-managed triggers opt out.
