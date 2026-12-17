# Journal reviews in Nullwright

In **Research**, search Crossref or OpenAlex, select records and check **Review journal records separately**. **Last papers** opens the last selection stored in this conversation. Search an index again for updated metadata. Each reader receives one record. The writer gets the checked material, the question and, by default, recent chat and project memory. Choose **Limit the writer to this request** to omit that history and project memory.

Review the call count before approving. **Read everything again** skips local reuse. The source disclosure under the reply separates reused notes from provider-reported input and cached tokens. Providers that omit cache measurements are excluded from the cache denominator.

## What changed

- The desktop routes Research through a text-only path for chat-capable models. A user chooses the search index. Models have no tool catalog, browser, desktop, sandbox or MCP access in this workflow. Vault excerpts go only to the writer. Summary-only models retain their existing restrictions.
- A completed note is eligible in the same thread when the reader version, provider, selected and resolved model identifiers, label, effort and entire supplied publication record match. Notes are renumbered for the current selection. The writer always runs. Forks skip inherited notes. Previously saved turns without a reader identity are ineligible. A gateway changing its underlying model without changing the visible identity cannot be detected.
- The next review uses a fixed citation reminder if the previous matching model's brief omitted numeric references or used an invalid number. A clean brief clears the reminder. A rejected review cannot supply reusable notes for its records. The app retains earlier outcomes on their turns. This bounded feedback loop never promotes generated prose into policy. Check the underlying paper before relying on a claim.
- The existing IndexedDB transaction commits completed readings and cost records before each subsequent call. A failed save pauses the review. After an interruption, use **Resume journal review** on the latest unfinished turn with the same model and effort. The original question and sources stay attached to the same turn. A separate unsent draft stays in the composer. Reviews with a custom skill require a fresh request. Unknown delivery stays visible in cost history. Approval is required because the interrupted request might already have incurred a charge.

## Evidence behind the choices

| Source | Application to this workflow |
| --- | --- |
| [Claw Code completion cache](https://github.com/ultraworkers/claw-code/blob/0791bdf912a005f4f06a28c7af965cbfba5805ae/rust/crates/api/src/prompt_cache.rs#L143-L184) and [workspace memory](https://github.com/ultraworkers/claw-code/blob/0791bdf912a005f4f06a28c7af965cbfba5805ae/rust/crates/runtime/src/memory_store.rs#L1-L9) | The cache checks a request fingerprint version and counts hits and misses. Nullwright uses a narrower thread boundary and reuses only bounded bibliography notes. |
| [Prime Agent session writes](https://github.com/PrimeIntellect-ai/prime-agent/blob/579665e7405214b68093724624533aa60a579882/crates/pa-daemon/src/session_store/write.rs#L29-L49), [ranking](https://github.com/PrimeIntellect-ai/prime-agent/blob/579665e7405214b68093724624533aa60a579882/crates/pa-core/src/refinement/ranking.rs#L242-L285) and [refinement filtering](https://github.com/PrimeIntellect-ai/prime-agent/blob/579665e7405214b68093724624533aa60a579882/crates/pa-core/src/session_engine/refinement_gate.rs#L17-L45) | Durable records and what reaches the model are separate decisions. An exact publication match is more appropriate than fuzzy retrieval when two versions share a DOI. |
| Zeng et al., *Freehand*, arXiv 2612.02442v1, pp. 9–10, 19, 31 | Context editing helped particularly on long tasks. Results varied by model. The controlled timing rerun covered 44 common tasks. This motivated an optional focused writer and a comparison using the same inputs. |
| Yu et al., *Self-Improvement Memory Enables Continual Recursive Self-Improvement*, arXiv 2611.18856v2, pp. 4, 8–10 | The authors kept edits with outcomes and provenance. Nine of ten paired coding continuations improved, one regressed. The desktop limits adaptation to observable citation errors and keeps user control over reuse. |
| [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching) and [latency guidance](https://developers.openai.com/api/docs/guides/latency-optimization) | Stable records and notes precede the changing question. Actual cache reads depend on the provider and are counted only when reported. |

## Local comparison

The same six synthetic Crossref records, deterministic reader replies and two distinct questions ran through the original and updated prompt builders. Counts cover reader and writer message bodies. They exclude chat history, provider instructions and response tokens.

| Request | Original calls | Updated calls | Original input characters | Updated input characters |
| --- | ---: | ---: | ---: | ---: |
| First review | 7 | 7 | 11,429 | 11,429 |
| Follow-up on the same records | 7 | 1 | 11,431 | 5,359 |

Both writers received all six excerpts and notes. The common writer prefix grew from 4,674 to 5,327 characters. A separate Electron test used real local storage and simulated replies. Restarting during the second of two readings preserved the first note and draft. After approval only reader two and the writer ran. No live inference, billed savings, latency or answer-quality equivalence was measured.
