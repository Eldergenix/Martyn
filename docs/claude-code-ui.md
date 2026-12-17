# Claude Code desktop interaction review

This review covers the Code tab in Claude Desktop 19.9903.1 on macOS. It
compares the packaged app with Anthropic’s [desktop guide](https://code.claude.com/docs/en/desktop).
The guide describes multiple layouts. Only static program behavior was
examined here. Exact layout, animation and runtime parity remain unverified.

## What the desktop code supports

Each entry separates an observed desktop operation from the interface
documented by Anthropic. The positions are approximate character offsets in
the emitted JavaScript. D refers to `.vite/build/mainView.js` unless a
different filename is given. A, B and C refer to `.vite/build/index.chunk-<id>.js`.

| Area | Local evidence | Documented interaction and remaining uncertainty |
| --- | --- | --- |
| Conversation | D at 263477, 269122 and 270498 exposes send, interrupt and queue controls. B · `CU1rLRv9` at 85683 passes attachments, priority and message identity to the session. At 102675 it requests a transcript tail or a page with a cursor. | [Transcript views](https://code.claude.com/docs/en/desktop#switch-view-modes) put the level of detail in the session title menu. Normal view collapses activity and keeps full replies. The exact message components and page sizes are unknown. |
| Composer and + | D at 277736 and B · `CU1rLRv9` at 104144 connect file selection to the working folder. | [Start a session](https://code.claude.com/docs/en/desktop#start-a-session) places environment, project, permission mode and model under the prompt. [Prompt controls](https://code.claude.com/docs/en/desktop#use-the-prompt-box) include Enter to submit, Stop to interrupt, plus for attachments and extensions, drag and drop, and @ for file context. Menu placement and row ordering vary. |
| Slash commands and skills | D at 287285 and B · `CU1rLRv9` at 123324 request available commands. B · `CNMVOMDj` at 252113 and 284080 applies a changed command list in preference to the initialization list. A · `4FnB9pV5` at 80240 exposes skill metadata on a separate agent-mode interface. | [Use skills](https://code.claude.com/docs/en/desktop#use-skills) describes a shared browser opened by typing / or selecting Slash commands under +. Picking a command highlights it in the input and leaves room for a task. The separate skill interface does not establish the full Code tab discovery order. |
| Plugins | D · `S0A1iCVn` at 590 and 1262 distinguishes changes from listing plugins on an SSH host. B · `CU1rLRv9` at 152306 supplies installed-plugin and chat-scope handlers. | [Install plugins](https://code.claude.com/docs/en/desktop#install-plugins) describes browsing and management via + or the sidebar. Package installation and execution were not tested. |
| Connectors and MCP | D at 288763, 290327 and 292633 distinguishes session server changes, refreshing status and reading CLI server state. B · `CU1rLRv9` at 99455, 128505 and 130149 delegates these to the session manager. | The [desktop guide](https://code.claude.com/docs/en/desktop) exposes a connector directory through + and a management page. [MCP configuration](https://code.claude.com/docs/en/mcp) is a separate concern from enabling a particular tool. No MCP connection was made. |
| Permission modes and approval cards | D at 285883 and B · `CU1rLRv9` at 121373 set a mode per session. D at 312307 registers for tool permission requests. B · `CU1rLRv9` at 115255 returns a decision for one request and identifies the card as its source. | [Permission modes](https://code.claude.com/docs/en/desktop#choose-a-permission-mode) include Manual, Accept edits and Plan. Other modes depend on availability or policy. Session preferences and individual approvals have distinct lifetimes. Exact card layout is unknown. |
| Model picker | D at 263676 and 292826 exposes model selection, effort and the list of available Code models. B · `CU1rLRv9` at 86819 and 134115 forwards these changes. C · `T3QaVw5t` at 233135 checks a requested model against the app-reported list before setting it. | The [desktop guide](https://code.claude.com/docs/en/desktop) locates model selection near the right edge of the composer row. The current layout includes effort. Availability varies by account and [model policy](https://code.claude.com/docs/en/model-config). These files do not establish provider entitlements or the meaning of CVP. |

## Evidence and limits

The input was `/Applications/Claude.app/Contents/Resources/app.asar` with
SHA-256 `7ab987ed91cd2a8213922643da37e325c8b64baf61803a5184e87a8bd6ffdc38`.
A, B and C reuse the retained selections and limitations recorded in the
[workspace review](claude-code-workspace.md#scope-and-evidence).

| Pass | REA evidence ID |
| --- | --- |
| D, selected application analysis | `ev_c801486c210554853392750e87239a6e53f2f09d2b83188187683db0395883f8` |
| D, summary | `ev_7b7fa7f3dda2272c9099f40e03e8a9c01db05dee7ab5c70726577564d9c180a5` |
| D, first page of main view facts | `ev_7853039dedac45a5c5dbd4d4e745a17feb46f63f45a356ad5b4c392d675f9f07` |

REA parsed all four files selected in D. These were the main view preload,
`index.chunk-S0A1iCVn.js`, `index.chunk-CZDHGCUm.js` and the main window’s
`MainWindowPage-C3LPrPRR.js`. The last file near 66749 handles reload and
error presentation. The selection left 1,567 files outside analysis. REA
reported nine archive integrity contradictions in native components and
bounded alias expansion. The cause of those discrepancies is unknown.

Confidence is high for the specific operations in the inspected files.
Their relationships are inferred from direct source reading across passes.
REA did not pair renderer calls to host handlers in D. The work did not
inspect personal transcripts, interact with the running app or observe the
complete on-screen conversation renderer. Visual reproduction and behavior
in another client require separate verification.

## Detached panes and Tasks in Claude Desktop 19.28495.1

This pass inspected the installed macOS release. The [workspace guide](https://code.claude.com/docs/en/desktop#arrange-your-workspace)
describes moving panes between windows, and the [background tasks guide](https://code.claude.com/docs/en/desktop#watch-background-tasks)
describes inspecting and stopping work. The observations below come from static
inspection of selected packaged JavaScript. Positions are approximate character
offsets in the shipped files. No user chats or account data were used as references.

| Question | Evidence and result |
| --- | --- |
| How are pane actions presented? | In P, `assets/v1/c4db265df-DfPwd649.js` near 9659, 19336, 21318 and 37453 contains the new-window button, layout menu, directional actions and close control. `c22450232-CMpkNRjc.js` includes the return-to-main command. These support a compact title and trailing window actions. Exact placement varies by mode. |
| What connects the windows? | In H, `.vite/build/mainView.js` near 1697, 58069 and 179063 includes a pop-out document setup, per-window appearance calls and a focused-pane close event. The ownership of Claude’s geometry store is unresolved. |
| What does the task panel show? | In T, `assets/v1/c20c585fd-UGYVH6R2.js` near 15840, 80937, 84437–87904 and 98161–101815 contains compact cards, running and finished groups, expandable output, stop controls and clearing finished entries. Runtime density and exact pixel parity are unverified. |

REA inspected four selected files for P and one for T in `ion-dist.asar`
(SHA-256 `76136e95aa4c0068f55ffc0e9018bccb8ff2da50dde5b51403e4aa11b3efcc4e`).
H selected the manifest and main-view preload of `app.asar`
(SHA-256 `4e4e63d474b71ab29c7e0583f8bf6745f838b7aaf11d44c654e0d06a9057a468`).
H recorded nine integrity contradictions in unpacked dependencies. Those files
were treated as untrusted and excluded from these UI conclusions.

| Pass | Retained REA evidence |
| --- | --- |
| P | `ev_8c6c3526ab857d0259771f08a514ebc831821f0f60988a9accd61c5b839d0b05` |
| H | `ev_01f83e629ae21e700c691b670406b1d3bc7a64bf9b495f4e20172763e74f2acd` |
| T | `ev_57c81a6fc07fcf68d1e0d60c7acbc48ec5f6c9b14406b5e9a87c83afa43c30e8` |

Nullwright keeps tab identity and window bounds in the conversation layout.
Moving a tab moves its live content into a [same-origin Electron window](https://www.electronjs.org/docs/latest/api/window-open).
The native close button returns the tab to the workspace. Quitting preserves
the detached state. These are Nullwright design choices. The isolated macOS
test restored two conversations with different window bounds and verified a
draft, a loaded browser view, dragging back into a split and restoring cleared
task entries. It did not start or cancel a live model job.

## Conversation and Activity in Claude Desktop 19.28495.1

The following findings use the same installed `ion-dist.asar` as P and T above.
Pass A selected three renderer files under `assets/v1/`. The references below
are approximate character positions or identifiers in those files. REA
inventoried 6,536 files and left 6,533 outside the selected analysis.
Relationships across that boundary and the exact rendering of a signed-in
Claude session remain unresolved.

| Pass | Retained REA evidence |
| --- | --- |
| A, selected renderer sources | `ev_8cfa58bdf69b212996062ab43933aefdb1271dca7b9d9a9862f93a5cd2e81b2a` |
| A, coverage and limits | `ev_1e969e3ebfc47e45d049641163e6416f9a4beac7c8e8834fa11b626a81c19e4c` |

| Question | Evidence and confidence | Result and limits |
| --- | --- | --- |
| Which sections belong in Activity? | High for labels. A, `c21f11e6d-DC_Fb7Bf.js` near 119550, 123205, 136864, 137524 and 200602. | Answered for Progress, Outputs and Used in this session. Nullwright groups them by conversation. Section order, disclosure defaults and pixel spacing in Claude are unverified. |
| How are tasks and child messages grouped? | Medium. A, `cb1e253a0-yhKU_F1G.js` near `subagentRowByToolId`, `cb6930dae-PZVih7xN.js` near Subagents and the task status labels, plus T. | Partially answered. The renderer distinguishes child rows and task states. Nullwright displays stored replies and outstanding reviews. It has no per-review start timestamps. |
| What dimensions and feedback are visible? | Medium. The two supplied dark screenshots show a checklist, elapsed status, file totals, document tile and indented replies. | Partially answered. At an assumed 2× scale, the layout uses 15/21 px text, a 120 px square tile and 28 px task rows. The Activity panel itself was outside the screenshots. Exact fonts, motion and full visual parity remain unresolved. |
| What do the numbers prove? | High for the local rendering and stored document checks. The screenshots alone do not establish how Claude attributes a change. | Nullwright counts complete unified diff hunks as proposals. Applied working-tree changes, command events and private reasoning are outside this view. The conversation can display partial reply text as described below. |

### Local interaction checks

In an isolated Electron profile, Claude Code wrote a meeting note with a
venue from project memory. Codex used the note to write an invitation in the
same thread. Both documents reopened after restart with the expected headings
and facts. Activity reopened the saved output and linked back to its message.
A subsequent Codex writing request showed live progress and a proposed
`notice.txt` diff with two additions and one deletion. The expandable summary
matched the returned text. The document check compares the saved reply and
its Markdown structure. Factual accuracy still requires separate review.

A 464 px wide Electron component sample exercised the table, checklist,
thinking timer and child disclosure with illustrative text. This check
covered presentation only. No live group of agents was started.

## Sidebar, conversation actions and composer controls

This pass used Claude Desktop 19.28495.1 on macOS. The installed renderer
was `Contents/Resources/ion-dist.asar`, SHA-256
`76136e95aa4c0068f55ffc0e9018bccb8ff2da50dde5b51403e4aa11b3efcc4e`.
Offsets below are approximate JavaScript string positions under `assets/v1/`.
REA analyzed selected files only. Direct resource reads and visual observations
supplement the retained views.

| Scope | REA parent and summary | Outside the selected files |
| --- | --- | --- |
| S · Sessions | `ev_baaee7fdf4feb1429a746aec42bb4977ec7ef2f7456056e74944d580a8cbf062` and `ev_2b29684c43fe53133f3751b78201ba32b636e677e4b5275da9e0f1c4fbd973cc` | 6,531 files |
| C · Composer | `ev_ce7c609eef23a4da5442165e0c5155f5e348293b1bf3feb5911b4efad6208054` and `ev_68c51d11d291604895af540e0716cb0a6b8796fcdae8de8ffb68853008907d36` | 6,530 files |

| Question | Evidence and confidence | Local implementation and limits |
| --- | --- | --- |
| Which icons and hover labels appear? | Answered for the observed states. S, `shared-27-CkAgxSVw.js` at 208210, 220220, 220973, 255347 and 256100 maps PR icons, numbers, read state and 500 ms tooltips. `index-DWfrx0pX.js` at 1330960 and 1333135 distinguishes leading and trailing placement and fork ancestry. Direct reads of `shared-22-CC4uxaGa.js` around 30990 show terminal PR precedence over automatic unread. `shared-styles-CHOzmi7S.css` at 11974 sets 6 px dots. High confidence in these rules. | Nullwright shows project groups, pins, a manual unread override, background replies, fork ancestry and the status of one explicitly linked public PR per thread. The cloud cue identifies a hosted model. Transcripts remain local. |
| What does More options expose? | Partially answered. S, `ce4f4374c-DxQE5DPv.js` at 27040–34000 assembles conditional actions. Direct read of `ccaadc91e-C8mMu5JH.js` at 962730–963580 shows the ghost horizontal dots and start alignment. The live Claude Code sidebar session menu confirmed the order of Open in, Pin, Mark as unread, Rename, Move to section, Fork, Continue in cloud, More, Archive and Delete. | Entries use available Nullwright destinations and projects. No transfer to Claude cloud, separate CLI session or shared workspace occurs. The live project view and session view have different controls. Exact title-menu parity across Claude account types is unresolved. |
| What does the meter count? | Partially answered. C, `cffce0648-n8-LoTOM.js` around 9115–9590, 10967–13197 and 17415–19900 shows a 14 px trigger, conditional plan or context data, and a top/end 360 px card with 8 px clearance. The active Claude account showed a plan usage indicator. | Nullwright estimates tokens from the draft, instructions, retained history and memory at four characters per token. If a model window is unknown the ring tracks the local 48,000-character transcript budget. Provider overhead, later tool output and subscription allowances are unknown. |
| What do project, branch and file pickers control? | Partially answered. C, `c5a37dedf-BlKb7oNV.js` around 12905–14020 and 21377, `ca690a791-CEYSO4b3.js` at 62671–66569 and direct reads of `c87a1fcb3-B6VChFbe.js` at 214424, 705439 and 712712 show environment slots, branch search and worktree options. | A native folder choice binds to a project or an ungrouped conversation. The selected branch scopes committed Markdown and plain text files for explicit attachment. It never checks out a branch or creates a worktree. |

For PR details the desktop main process reads GitHub’s public
[pull request](https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request),
[check runs](https://docs.github.com/en/rest/checks/runs#list-check-runs-for-a-git-reference)
and [combined commit status](https://docs.github.com/en/rest/commits/statuses#get-the-combined-status-for-a-specific-reference).
The saved snapshot refreshes on reopening after five minutes or on manual refresh.
Incomplete check results cannot produce a passing badge.

An isolated Electron profile with example conversations exercised the title
and sidebar menus, a live public PR link, unread toggling, pinning, forking,
project switching and native folder selection. Selecting a committed document
raised the local context count from 155 to 980 characters before sending.
Restarting with the normal renderer restored the fork, folder and branch.
No model request was needed. The visual comparison covered dark mode only.

## Conversation rendering and review

The following observations use the same installed Claude Desktop build and
archive digest as the sidebar pass. File offsets refer to the original
JavaScript strings under `assets/v1/`. The retained projections cover selected
resources. They cannot establish identical behavior across account types.

| Area | Reference evidence | Implementation and limits |
| --- | --- | --- |
| Tables and code | High confidence. `c19e90103-CdfIp0-C.js` at 58998 and 70976–73328, `c94572806-B42M7VDw.js` at 1100–2720, `c19e90103-B4n9iJUc.css` at 6142–8120. REA parent `ev_7cb51228b64120fcab093c061dc409e70f3c962f9fdcb48cf36ff9f72fb9c59b`, summary `ev_854649bc77a87dff95baa88c38b2e0f470a9ce35895ce8f72d83d54e682ba603`. | Top-level tables expose Expand table on overflow after generation. The dialog borrows the preceding heading. Nested tables retain normal Markdown rendering. The code copy action uses the original fence content. |
| Tasks and documents | High confidence for folding and actions. Activity pass A, view `ev_60b4d0d82e80cea43911cc5fab4b957b4724219cfa7c41da66cfbd7ced3c73c8` and `c21f11e6d-DC_Fb7Bf.js` near 141830. Direct reads of `cca020b37-CiPwY_0Z.js` at 2313–8460 and `c3fef5c6f-BZm-ZnYk.js` near 134066 and 227703. | The panel keeps two recently completed steps visible. Inline lists retain all steps. Thumbnails open the existing artifact tab. The 120 px tile uses the supplied screenshot as a guide. The four-child cutoff is an approximation. |
| Changes, commits and pull requests | High confidence for the seven-character SHA and full copy action in `ca9ee6f68-yC6kX71P.js` near 100658 and `c165e649d-BWd-MzxJ.js` near 142407. `c53dd7749-C5gjboJ0.js` near 36943 and 54760 and `c9dc4e486-FYAEgXDB.js` near 419614 show PR and change actions. REA parent `ev_b755ec91802b3884bbf4acfbcb3b12d024b11c2f83dbe68218c8309e915a9b0c`, summary `ev_38db9cc3b2da67b1d9bf845e82551f66378fe708119fdabf2d4e924d453ac788`, 6,532 files outside the selection. | Partial match. Proposals expand to numbered hunks. The branch menu reads up to ten recent commits in the linked folder, counting renames as a deletion and addition. Opening a linked public PR requests the first 100 files and commits from GitHub. These are separate read-only sources. |

### Live replies

[Claude Code streaming](https://code.claude.com/docs/en/headless#stream-responses)
supplies text deltas for ordinary chats. Only a successful final result enters
conversation history. [Codex exec](https://developers.openai.com/codex/noninteractive/)
retains its stdout behavior, which can deliver a single final message.
Plain OpenRouter and Hugging Face router chats support
[server-sent text deltas](https://openrouter.ai/docs/api/reference/streaming).
Other routes, including tool-enabled conversations, retain final replies.
Only pending messages subscribe to in-memory previews. A disconnected stream
never triggers automatic replay.

In an isolated dark-mode Electron profile, the nine-column table opened
under its preceding heading after updating a checklist. Both checked items,
the selected artifact tab and two Claude replies survived a renderer reload.
The next Haiku reply grew from two visible rows to nine with Stop still
available. The linked public PR showed four files and one commit. A local
SHA-256 commit matched Git at five additions and two deletions. The artifact,
checklist and proposed patch used sample content. No pixel-diff comparison,
live cloud gateway stream or new Codex subscription run was performed in
this pass.
