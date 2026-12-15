# GPT-6 Luna implementation

Implemented in local source on October 5, 2026, following [the documentation review](GPT-6-LUNA-REVIEW.md). This records source changes, not deployment or live provider acceptance.

| Area | Implemented behavior |
| --- | --- |
| Model policy | OpenAI remains fixed to `gpt-6-luna`. Settings and environment overrides cannot replace it. Chat explicitly uses medium reasoning; internal structured extraction uses low reasoning. |
| Prompts and skills | Stable application rules and bot identity are separated from editable preferences, saved memories, workflows, and external pages. Relevant workflow metadata is selected first; bodies load on demand. An optional frontend implementation skill preserves the app's design preferences. |
| Responses transport | Typed media and tool history, encrypted reasoning replay, call IDs, annotations, CRLF streaming, incomplete/refused responses, and a reserved final-answer step are handled explicitly. Opaque provider state remains private to the account, chat, and member. |
| Continuation | Exact-prefix replay is invalidated when policy, history, app catalog, or selected documents change. Previously discovered tools are checked against the current catalog before reuse. |
| Web search | Native web search is available in OpenAI chats. Explicit web research can force the initial search. Source cards and search activity survive streaming, saved history, copying, and exports. |
| Documents | The composer offers Search documents. Native selection uploads selected documents, tracks indexing, searches only ready authorized files, and supports removal, expiry, and citation lookup. Stores are scoped to account, chat, and credential. Removing a document suppresses it immediately, cancels the room's active turn, and requests remote deletion. |
| MCP and discovery | Ranked native client tool search returns real current schemas. Existing local executors retain account and approval authority. Structured results, media blocks, output schemas, annotations, and errors survive the bridge. Third-party annotations cannot grant concurrency. |
| Tool execution | Strict schemas are enabled for compatible first-party tools. Optional nulls are restored to omitted fields before local execution. Independent trusted reads run with bounded concurrency; mutations and computer actions remain ordered. Computer use activates only after target selection. |
| Context and usage | Shared conservative budgets reserve room for history, references, tool results, and output. Internal summaries and learning proposals use strict JSON schemas. Cache-write and reasoning usage are preserved when reported by the provider. |

## Explicit capability gates

Native async and programmatic tool transport support is implemented, together with a durable async task registry that preserves original call identity, cancellation state, delivery receipts, and unknown outcomes after restart. These modes are **disabled in the managed Luna application policy** because support for this exact model/request combination has not been confirmed. Application calls and deferred discovery cannot bypass the gate through preferences or environment settings. The active chat path uses the bounded ordinary tool scheduler.

## Evidence and limits

Focused tests passed for transport, schema handling, prompts, MCP discovery/results, durable async tasks, document lifecycle, typed inputs, continuation isolation, model locking, citations, and routed group/follow-up behavior. The final integration selections passed 16 provider/state/citation tests and 27 document/router tests. Additional targeted follow-up checks passed for restored tool authorization and strict schema normalization.

The previously reported source and renderer type errors were subsequently fixed at the user's request. Both focused type checks now pass, as do the two affected composer-reference tests. Fixes preserve optional-field semantics, validate reference records before access, use the actual Electron parent-port contract, align gateway automation events with the renderer subscription, and complete the timeline-method telemetry map.

No live inference or document uploads, application build/restart, deployment, or release work was performed. Exact provider acceptance, visual runtime behavior, and async/programmatic Luna availability remain unverified.
