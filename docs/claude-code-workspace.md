# How Claude Code organizes a workspace

This is a partial static review of Claude Desktop 19.9903.1 on macOS. The question
was how Code keeps a conversation, a project, and durable context separate.
No personal chats, workspace files, or login data were needed for the review.

## Findings

The locations below are approximate character offsets in the emitted JavaScript
under `.vite/build/index.chunk-<id>.js` in this build. A, B and C identify the
REA selection passes below. Confidence applies to each observed operation only.

| Question | Evidence from the desktop bundle | Confidence and remaining limits |
| --- | --- | --- |
| How does a thread retain its messages? | A · `4FnB9pV5` near 67785 retrieves buffered messages for a session and maps a CLI session ID. `B7QQA6YD` near 52004 checks for a JSONL transcript by that ID across candidate folders. | High for identity and lookup. Partial for resume across different machines. |
| How is a project identified? | A · `9L9Dld-g` near 14532 lists projects. B · `CU1rLRv9` near 55153 considers the working directory, original directory and worktree path. C · `T3QaVw5t` near 19948 tracks both current and original folders. | High for folder associations. Partial for the sidebar grouping algorithm. |
| How do history and archive work? | B · `CNMVOMDj` near 328143 orders resume candidates by modification time. C · `DDtwcwLR` near 537723 constructs session metadata with creation, activity, archived state and selected folders. A · `4FnB9pV5` near 64314 and 66511 has distinct archive and unarchive operations. | High for reversible archive and recency. Search indexing and retention remain unverified. |
| How are skills located? | B · `CU1rLRv9` near 36183 checks for a skill manifest named `SKILL.md`. | Partial. The manifest check does not establish the entire skill discovery or execution order. |
| How does MCP fit in? | B · `C4kanXLH` near 64486 associates tools with servers, sources and user or folder scope. | Partial. No live server, approval flow or tool execution was tested. |
| How does memory differ from a transcript? | B · `CNMVOMDj` near 61083 controls automatic memory for a session. C · `DDtwcwLR` near 316833 references a memory directory and an index snapshot. | Partial. The timing and rules for writing memories remain unresolved. |

Anthropic describes the user-facing behavior in [Desktop](https://code.claude.com/docs/en/desktop),
[session management](https://code.claude.com/docs/en/how-claude-code-works),
[skills](https://code.claude.com/docs/en/skills), [MCP](https://code.claude.com/docs/en/mcp)
and [memory](https://code.claude.com/docs/en/memory).

## Nullwright implementation

Nullwright owns its own project and thread IDs. Moving or renaming a chat leaves
its ID intact. An archive flag keeps it searchable in Archived. Each project
can supply explicit notes. Users can inspect the selected provider and whether
their notes will be sent before sending a turn. Nullwright does not read the
Claude transcript store, discover skills, start MCP servers or infer memory.

The renderer saves turns in IndexedDB. It commits an outgoing message before
calling the Electron bridge. Interrupted turns remain visible with delivery
unknown. A new turn includes only the most recent complete pairs that fit the
context window and the user's new message. This follows the explicit history
approach described in [OpenAI's conversation state guide](https://developers.openai.com/api/docs/guides/conversation-state).
Using local history allows switching models. Large conversations lose their
oldest context on subsequent requests, while the local transcript stays intact.

## Scope and evidence

The inspected file was `Claude.app/Contents/Resources/app.asar`, SHA-256
`7ab987ed91cd2a8213922643da37e325c8b64baf61803a5184e87a8bd6ffdc38`.
REA reported nine integrity discrepancies, including one in a native binding.
The cause is unknown. The review treated the archive as untrusted and inspected
selected code statically. A large chunk exceeded the analysis heap and later
passes reached time limits. Direct reading of selected bundled functions
supplemented the partial analysis. Runtime parity with Claude was not tested.

| Pass | REA evidence ID |
| --- | --- |
| Initial archive | `ev_c9bbb5f1cf9d2a5e87c8b5b05fb4af0115083485edf470381a828d44cc4fb143` |
| A | `ev_bdbd8fb475ab11e8b59a031907a79788f698511861da26bb38a39470517d8258` |
| A page | `ev_1f30e695649a3ae28d46bda1d3bab3988afb19f54d9b2c9c864b7fc977e13142` |
| B | `ev_608f476160f65c0ad467fa6bf0cf836540f355335909d5eb71feb31207811394` |
| C | `ev_7bce751dc7d8bb71219a6760586c1adb21e330797f475ef6e14d4cd9ff268e0d` |
