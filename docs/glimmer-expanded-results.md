# Glimmer coding results with 40 training functions

Martyn-main · Apple M3 Max · 36 GB unified memory · 19 December 2026

**The adapter passed 6 of 12 fresh coding tasks. The unmodified GGUF passed 3.** The three new passes were checkpoint counts after a reset, crash recovery for a journal and cached input token accounting. No previously solved task was lost across all 28 paired tasks. The model still failed six fresh tasks, including all four run record and lesson tasks.

The first two gains involved journal rules also exercised by the training set. Excluding the three most closely related tasks, the result was 3/9 for the base and 4/9 for the adapter. All four self-contained utilities passed with the adapter. The unchanged ExecuTorch control passed 4/12.

The local selection rule accepted this adapter in the isolated benchmark profile. The active IDE model and overnight schedules were left unchanged.

## Executable results

| Set | Base GGUF | Trained GGUF | New passes | Lost passes |
| --- | ---: | ---: | ---: | ---: |
| Fresh holdout | 3/12 | 6/12 | 3 | 0 |
| Original regression suite | 9/10 | 10/10 | 1 | 0 |
| Development | 2/6 | 3/6 | 1 | 0 |

Development informed candidate selection. The original ten cases protect earlier behavior. Only the twelve fresh functions count toward the final improvement. These are Python 3.13 function-generation tasks adapted from the Martyn codebase. The fresh set has 70 assertions. Each model got one attempt per function, with execution in a fresh offline Linux VM. No tests or implementation sources were provided to the model.

### Fresh tasks by type

| Task family | Base GGUF | Trained GGUF | ExecuTorch control |
| --- | ---: | ---: | ---: |
| Journal events | 0/4 | 2/4 | 0/4 |
| Run records and lessons | 0/4 | 0/4 | 0/4 |
| Self-contained IDE utilities | 3/4 | 4/4 | 4/4 |
| All twelve | 3/12 | 6/12 | 4/12 |
| Excluding three related journal tasks | 3/9 | 4/9 | 4/9 |

The twelve tasks were written independently of the training and development sets. The eight schema-dependent tasks expect knowledge of Martyn’s JSON field names. The other four specify all required fields. Three use familiar journal rules with changed inputs or outputs. They are identified below as related. The nine-task comparison excludes all three. Other project tasks still rely on Martyn-specific knowledge. This is a measure of performance under a fixed budget on this project. It cannot establish a general improvement across languages or repositories.

| Fresh task | Base GGUF | Trained GGUF | ExecuTorch |
| --- | --- | --- | --- |
| Current patch verdict (related) | Limit | Import | Limit |
| Truncated tool time by name | Limit | Limit | Limit |
| Checkpoint counts after reset (related) | Limit | Pass | Limit |
| Recover the journal tail (related) | Limit | Pass | Limit |
| Notify newly unblocked owners | Limit | Limit | Limit |
| Model changes across forks | Limit | Fail | Limit |
| Queue patches for rechecking | Limit | Fail | Limit |
| Latest lesson score changes | Limit | Fail | Limit |
| Search and rank threads | Pass | Pass | Pass |
| Aggregate cached input tokens | Limit | Pass | Pass |
| Combine tool registries | Pass | Pass | Pass |
| Find missing Markdown sections | Pass | Pass | Pass |

A pass requires a normal stop and every assertion for that function. Limit means the 768-token cap was reached. Import means the program used JSON without importing it. Fail covers other errors and incorrect results.

## Generation budget

| Fresh run | Completion tokens | Truncated | Median request |
| --- | ---: | ---: | ---: |
| Base GGUF | 8,602 | 9 | 84.89 s |
| Trained GGUF | 7,517 | 2 | 71.01 s |
| ExecuTorch | 8,298 | 8 | 31.92 s |

The three new passes were all tasks where the base hit the token limit. The 8,192-token context, temperature zero, low reasoning effort, 768-token completion cap, task order and prompts stayed fixed. Completion counts include reasoning. Timings exclude server startup and VM grading. The Mac was shared and load varied. The timings do not establish a speedup.

## How the comparison was protected

- The training set contained eight earlier utilities and 32 new functions grounded in Martyn source. The new examples operate on journal entries, run records and lessons using constructed test data. No private run logs were included. The program checked IDs, signatures, prompts, checks and solutions for exact duplicates after whitespace and case normalization.
- Training used one deterministic shuffle, twelve Adam steps, rank 8, alpha 16 and a learning rate of 0.00005. Each batch held three or four independent sequences. All 52 decoder layers and the output projection were adapted. All 834 saved factors changed from their initial values. The weights of the base 30B Q4_K_M model stayed frozen.
- On three separate validation answers, exact agreement changed from 0/3 to 3/3. Mean teacher-forced loss changed from 0.144321 to 0.030794 nats per token. These checks use the correct preceding tokens and are reported separately from generated programs.
- The adapter was frozen after the development and original checks. The same llama.cpp b13489 server loaded zero adapters for the base and exactly one adapter at scale 1 for the candidate. The ExecuTorch Metal INT4 export was run separately as an unchanged control. It does not consume GGUF adapters.
- The first grader shared Python globals with the assertions, which supplied a missing import to one program. The corrected grader gives tests only the submitted function. All 56 initial GGUF answers across the three paired suites and all 61 reference solutions were replayed in fresh VMs. No prompt, assertion, generated answer or adapter changed. All references passed. The patch verdict lost its false pass, reducing the candidate score from 7/12 to 6/12. Only the corrected scores are reported. The ExecuTorch control used the corrected grader from the start.

The selected adapter's SHA-256 is `9a8b2cbced387318cefd0914a5e70ebecdb812628033b3600b7203dbc4bfcfa0`. The held-out case file's SHA-256 is `fe4ee5d48dfb338425177d0b1d0b50d33ee255fd46600ff3a0f4763ba7c81118`.

[Run the experiment](../training/benchmark/README.md#expanded-coding-experiment) · [Inspect the fresh tasks](../training/benchmark/dataset/heldout.json) · [Previous eight-example run](local-model-coding-results.md)
