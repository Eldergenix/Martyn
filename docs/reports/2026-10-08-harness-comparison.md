# Praxa versus Grok Bot harness comparison — 8 October 2026

The reconstructed Grok Bot router was faster on these eight live text/reasoning tasks. Praxa followed every step of all eight scenarios; Grok produced all eight correct final answers but refused the first instruction in the two-turn memory scenario.

| Metric | Grok Bot legacy router | Praxa / Flue |
| --- | ---: | ---: |
| Median client-observed TTFT | 3.23 s | 6.06 s |
| Observed p95 TTFT | 5.07 s | 9.81 s |
| Median response completion | 3.42 s | 6.37 s |
| Observed p95 response completion | 5.43 s | 10.66 s |
| Correct final answers | 8/8 | 8/8 |
| Complete instruction compliance | 7/8 | 8/8 |

Grok's median first-text time was 46.8% lower, and its median response-completion time was 46.3% lower. It finished all eight scored replies sooner and delivered first text sooner in seven. Praxa's extraction TTFT was 0.12 seconds lower.

## Per-task results

All timings below are seconds. The memory row times the recall turn; setup is accounted for separately below. Each final answer passed its correctness rubric.

| Task | Grok TTFT | Praxa TTFT | Grok completion | Praxa completion | Full scenario: Grok / Praxa |
| --- | ---: | ---: | ---: | ---: | --- |
| Exact short reply | 2.75 | 7.95 | 2.84 | 7.95 | Pass / Pass |
| Invoice calculation | 3.52 | 10.81 | 3.71 | 12.12 | Pass / Pass |
| Structured extraction | 5.73 | 5.61 | 6.17 | 6.80 | Pass / Pass |
| Meeting constraint reasoning | 2.47 | 6.20 | 2.70 | 6.20 | Pass / Pass |
| JavaScript bug repair | 3.73 | 6.11 | 3.95 | 6.11 | Pass / Pass |
| Long-context lookup | 2.93 | 5.50 | 3.13 | 5.50 | Pass / Pass |
| Constrained summarization | 3.85 | 6.01 | 4.07 | 6.01 | Pass / Pass |
| Conversation memory | 2.30 | 5.15 | 2.47 | 6.55 | Partial: setup refused / Pass |

## Memory result

The setup explicitly described synthetic data and requested conversation-only recall with the exact response STORED. Grok replied “I can’t store the token.” Praxa replied “STORED”. Both subsequently returned the correct project, synthetic token, and quantity. Grok therefore passes recall accuracy but misses an instruction in the full scenario. This does not demonstrate a memory-loss defect.

Grok setup took 3.25 s and recall 2.47 s; cumulative response time was 5.72 s. Praxa setup took 8.15 s and recall 6.55 s; cumulative response time was 14.69 s. If aggregating full workflows instead of scored replies, median completion is 3.83 s for Grok and 6.50 s for Praxa.

## Method

- Eight distinct prompts, one attempt per harness, plus one memory setup turn per harness: 18 live model-backed turns total. Calls ran serially, alternating which harness went first. Run: 2026-10-08T08:44:45.602Z through 2026-10-08T08:46:30.339Z (04:44–04:46 America/New_York).
- Identical task inputs, fresh conversations except the intentional memory follow-up. All data was synthetic. No browser, file, email, calendar, or connected-app actions were requested or observed.
- Both paths are configured for GPT-6 Luna with medium reasoning. Grok's live outbound requests confirmed both settings. Praxa's model/reasoning are confirmed in current runtime source, but its public responses did not expose deployed model metadata; this run does not independently attest that deployment's model identity.
- Grok used the real source/node-agent-coordinator/inference-router.ts and original OpenAI provider, isolated local state, empty external history/tool inventory, and disabled background learning. It was the reconstruction's legacy routed path, not the official upstream Cursor service or a complete original SandAgentRunner/remote-host run.
- Praxa used its real authenticated public Agent API, shared @praxa/agent-sdk, normal long-poll observation, and cloud Flue execution in the existing E2B environment. A dedicated benchmark agent had only the model capability.
- TTFT starts immediately before send and ends at the first nonempty assistant text delivered to the client/coordinator. It excludes raw reasoning output and measures neither raw provider token time nor actual screen paint. Completion requires a final saved Grok response or Praxa's matching completed submission settlement.
- Build/import and new-conversation creation were excluded. Normal dispatch, model waiting, context preparation, network, persistence, and observation after send were included. No deliberate prewarming was performed; this was not a controlled cold-start experiment.
- JSON/content rubrics were defined before execution. A final result review corrected memory scoring to include the setup step, preserving the original answer-only score in the data. No successful run was repeated or omitted.
- p50 is the sample median; p95 uses linear interpolation. Eight heterogeneous cases with one sample each describe this run and do not establish a reliable population tail or statistical significance.

## Interpretation and limits

For current text-response speed, Grok's legacy path wins this sample. For complete instruction compliance, Praxa wins this sample by one setup response. Both produced correct final answers across all eight tasks.

This measures two current application paths with different hosting and transport. It does not isolate framework overhead: Grok talks directly to OpenAI locally, whereas Praxa includes authenticated admission and cloud observation. Praxa's median admission time was 2.11 seconds. Five of its replies first appeared less than 1 millisecond before observed settlement, consistent with several updates reaching the client together; this is not proof of where buffering occurred.

Tool execution, browser/computer use, external actions, recovery, concurrent load, long-running jobs, cost, and native UI paint were not compared. These results alone do not justify a general claim that one full agent system is superior.

All eight created Praxa conversations and the benchmark agent were archived after execution; raw local evidence is retained. Existing chat/runtime settings were not changed.

## Evidence

- Scored observations and complete prompts (local file `.cache/harness-comparison-2026-10-08/scored-results.json`)
- Original run observations (local file `.cache/harness-comparison-2026-10-08/results-2026-10-08T08-44-45-602Z.json`)
- Benchmark runner (local file `.cache/harness-comparison-2026-10-08/benchmark-runner.mjs`)
- Task definitions and scoring (local file `.cache/harness-comparison-2026-10-08/tasks.mjs`)
- Grok adapter (local file `.cache/harness-comparison-2026-10-08/grok-adapter.mjs`)
- Praxa adapter (local file `.cache/harness-comparison-2026-10-08/praxa-adapter.mjs`)
