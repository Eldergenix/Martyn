# Projects in Martyn desktop

Projects opens above Scans. The project conversation coordinates the work. The Threads pane contains separate histories, drafts, model choices and approvals. Search a title or message and press Return to open a result. Use the thread menu to open a separate tab. The Context pane contains project material and the Tasks pane shows the coordinator’s checklist. The application uses the [existing Martyn composer](../frontend/src/bounty/chat/Composer.tsx) in both columns.

## Reference and limits

The local reference was Claude Desktop 19.39161.4, Code → Projects beta. The inspected `ion-dist.asar` had SHA-256 `3c1742e17faef5a55234acb80b0bdeb8d91c22d1a976d704229b53bc3ecd481a`. The retained REA renderer analysis was `ev_040c03b172affd6705a5e9b30c01546c4e92b9fc05ad35dc4a92ff42b2239e6b`. The thread view was `ev_1645e7583df8a905496efbbfcba6360c169f2c594445826c54d2a4c9662de378`. A separate app archive failed an unpacked-file integrity check.

| Area | Reference | Local behavior |
| --- | --- | --- |
| Browse and setup | Live project cards, pin, sort and name/goal/context dialog | Local files and folders, public GitHub text snapshots and selected documents exposed by an existing Drive resource connector. Account-based cloud repository suggestions and Drive sync are unavailable. |
| Panes | Live 47/53 split and 45 px header. Renderer chunks `cca4865c3` and `c10f0af0c` contain thread navigation and grouping. | [ProjectSpace](../frontend/src/bounty/projects/ProjectSpace.tsx) persists the layout. [ProjectThreads](../frontend/src/bounty/projects/ProjectThreads.tsx) keeps search and grouping state while a worker is open. Animation timings, multiple windows and arbitrary splits have partial coverage. |
| Menus and settings | Chunks `c0c543e99`, `cca4865c3` and `c57eefbba` contain keyboard navigation, nested choices, instructions, auto memory and confirmation before changing existing workers. | The [menu](../frontend/src/bounty/projects/ProjectMenu.tsx) and [settings](../frontend/src/bounty/projects/ProjectSettings.tsx) preserve Martyn icons and permissions. Users can keep existing model choices when updating defaults. |
| Coordination | Chunks `c53dd7749` and `c44e31986` contain delegation, status and checklist events. | [Project tools](../source/electron-main/nullwright/projectTools.ts) validate inputs. The [project runtime](../frontend/src/bounty/projects/projectRuntime.ts) limits delegation to four read-only assignments per turn in the current project. Workers cannot recursively delegate. Hosted scheduling and the full remote permissions model are unknown. |

The live settings dialog groups General, Notifications, Memory, Environment, Usage and Advanced. New workers inherit the coordinator’s current selection unless the project specifies a separate model or effort. Applying a new default to existing threads is optional. Background notifications omit conversation content. The Threads attention setting covers unsuccessful replies and replies ending in a question mark.

The plus menu exposes Scheduled tasks and Custom view. Scheduled tasks uses Martyn’s existing local scheduler and its model and folder requirements. Custom view saves one named set of search, group, sort and visibility preferences per project on this device. Claude’s remote scheduler and cross-device state are separate services.

## Model behavior

The installed client resolves the selected route through Martyn’s existing connections. Missing models require a new selection. Claude Code uses the user's CLI account. The subscription process drops inherited API overrides to prevent a false login from a proxy token. See [Claude Code authentication](https://code.claude.com/docs/en/authentication). Codex uses [structured CLI events](https://developers.openai.com/codex/noninteractive) and saves the final message after the turn completes. Actual text-delta support varies by provider.

Manual `/compact` creates a bounded summary and keeps earlier turns for display. Future requests carry the summary, later exchanges and the current request separately. Automatic compaction also budgets for a smaller model window. Provider usage reports determine cache counts. Martyn’s summaries and cache accounting are local design choices. Claude’s hosted compaction and caching policy are unknown.

Foreground Glimmer turns reserve the next GPU slot while waiting. Cancellation releases their reservation. A cooperating background worker yields between jobs. The MLX project path uses the same short conversational pass as base Glimmer before loading a tool catalog. A request for tools goes through the normal permission checks. A machine-specific local build may set `MARTYN_LOCAL_BUILD` to an absolute approved runtime directory named `.build`. Neither the model files nor a machine-specific path belongs in source control.

## Desktop account and app settings

On the same installed Claude version, the account menu appears above the bottom profile button. The sign-in host has a centered card and browser approval states. The retained login route evidence is `ev_894d2dfdaa1488db72d845512e53470846446dc8efb3496dd17137ed1bcb6e8d`. The global settings navigation is in `cc011544b`, evidence `ev_4db75a1791ac3dbd781b611afc4110ab66aaa21fb5bc6d45b5a157c0cae1df97`. The desktop uses a searchable settings dialog over the current workspace and keeps Martyn’s model providers, tools and privacy preferences.

Martyn uses its [Cloud workspace account](../apps/README.md). The isolated Cloud workspace window handles email sign-up and password entry. Browser sign-in uses the existing five-minute device approval flow. The sidebar reads the current session on return. The main process passes only display fields, available methods and a short comparison code to the UI. Signing out ends that cloud session. Local projects and model subscriptions are independent, including Claude Code authorization. Claude-specific plans, organizations and billing are not part of a Martyn account.
