# Local coding benchmark for Muse Glimmer 1.5

Measured on an Apple M3 Max with 36 GB unified memory, macOS, 19 December 2026.

**The corrected GGUF adapter matched the base at 9/10.** Both hit the token limit on agent routing. The corrected adapter restored the two passes lost by the first adapter, diff parsing and citation validation. It used 1.1% more tokens than the base on their nine shared passes. Neither candidate met the requirement to solve at least one new task without losing any previous pass. Both selections were rolled back in the benchmark profiles.

Exact reference agreement improved from 0/3 to 2/3 on the separate validation set. This did not translate into more working programs on the executable suite. The unchanged ExecuTorch control passed all ten tasks on both runs.

## Executable results

| Runtime | Phase | Pass@1 | Total completion tokens | Median request |
| --- | --- | ---: | ---: | ---: |
| Glimmer GGUF | Base | 9/10 | 4,443 | 41.30 s |
| Glimmer GGUF | First adapter | 8/10 | 1,163 | 15.01 s |
| Glimmer GGUF | Corrected adapter | 9/10 | 4,485 | 51.74 s |
| ExecuTorch control | Before | 10/10 | 4,475 | 17.14 s |
| ExecuTorch control | Repeat | 10/10 | 4,475 | 22.91 s |

Each cell below gives the result and completion tokens reported by the server. A limit means the generation hit the 768-token cap. The ten tasks contain 65 assertions. All assertions for a function must pass in a fresh offline Linux VM. Each prompt received one attempt without access to the tests. The ten functions translate real Martyn behaviors into Python. They test code generation in isolation and exclude repository navigation and interactive tools.

| Task | GGUF base | First adapter | Corrected adapter | ExecuTorch before | ExecuTorch repeat |
| --- | ---: | ---: | ---: | ---: | ---: |
| route | Limit · 768 | Pass · 130 | Limit · 768 | Pass · 727 | Pass · 727 |
| topics | Pass · 337 | Pass · 123 | Pass · 288 | Pass · 269 | Pass · 269 |
| blockers | Pass · 564 | Pass · 91 | Pass · 490 | Pass · 618 | Pass · 618 |
| call-key | Pass · 188 | Pass · 41 | Pass · 210 | Pass · 170 | Pass · 170 |
| polling | Pass · 307 | Pass · 97 | Pass · 375 | Pass · 322 | Pass · 322 |
| lesson-diff | Pass · 375 | Pass · 102 | Pass · 497 | Pass · 367 | Pass · 367 |
| stream | Pass · 629 | Pass · 239 | Pass · 549 | Pass · 669 | Pass · 669 |
| transcript | Pass · 381 | Pass · 106 | Pass · 348 | Pass · 513 | Pass · 513 |
| hunk | Pass · 532 | Fail · 136 | Pass · 475 | Pass · 543 | Pass · 543 |
| citations | Pass · 362 | Fail · 98 | Pass · 485 | Pass · 277 | Pass · 277 |

## Tokens on tasks both versions solved

Each comparison includes only the tasks passed by both the base and that adapter. This excludes incomplete programs and short incorrect answers. Counts include all generated tokens reported by the server. A negative change means fewer tokens for the same set of solved tasks.

| Comparison | Shared passes | Base tokens | Adapter tokens | Change |
| --- | ---: | ---: | ---: | ---: |
| First adapter | 7 | 2,781 | 799 | -71.3% |
| Corrected adapter | 9 | 3,675 | 3,717 | +1.1% |

## How to interpret the scores

The base ran out of tokens on agent routing. The first adapter finished routing but lost two other passes. It counted unchanged lines as additions and deletions in a diff, and accepted non-ASCII digits in bracketed citations. Martyn rolled that candidate back in the isolated benchmark profile.

The first run rewarded the model for emitting the final-answer header. This could bias it toward ending deliberation early. The corrected training run kept the same header as input and scored only the verified answer and end token. The examples, order, settings and held-out tests stayed the same. Because the first result informed this change, the corrected run is a regression comparison. Establishing a general gain would require new tasks.

The token cap matters. An otherwise capable model may run out of space before finishing its answer. Request duration includes generation and excludes model startup and VM checks. The Mac was shared and system load varied. A single run cannot establish a throughput improvement.

## Separate reference validation

| Weights | Exact answers | Mean loss in nats per token |
| --- | ---: | ---: |
| Base | 0/3 | 0.144321 |
| First adapter | 2/3 | 0.043600 |
| Corrected adapter | 2/3 | 0.038448 |

These scores use teacher forcing. Each token is predicted given the correct preceding tokens. The loss is averaged equally across the three validation functions. The coding score above measures independently generated programs.

## Training and controls

The [example set](../training/benchmark/examples.json) has eight VM-verified training functions and three distinct validation functions. Neither set includes any of the ten executable tasks. Both training runs started from the same unmodified 30B Q4_K_M model. Each used eight Adam steps, rank 8, alpha 16 and learning rate 0.00005. The trained projections span all 52 decoder layers and the output head. A separate readback compared all 834 saved tensors against their initial values and matched the worker's recorded changes.

The GGUF server used llama.cpp b13489 with no adapter for the baseline and one adapter at scale 1 for each comparison. The corrected adapter contains 54,065,664 parameters and occupies 216,319,808 bytes. Its SHA-256 is `b95a45d5717de13973340421656a1dfe42772ab88efcdf901e042d7ecda9d74b`. The active IDE profile was unchanged.

The ExecuTorch Metal INT4 control used the same export in both phases. Its snapshot was `e290bb1556dce9ffc4d90b19ee819ea3b5ad89f9/metal-int4-text/model.pte`. The repeat ran after the first training run, before the correction. It returned the same source on all ten tasks. ExecuTorch did not load GGUF adapters. All phases used the same prompts, order, temperature zero, low reasoning effort, an 8,192-token context and a 768-token completion limit.

## ExecuTorch tool workflow

The pre-existing server on port 8000 returned HTTP 429 and then became unreachable. A separate local instance on port 18447 used the installed ExecuTorch model. A live run through Martyn's provider loop read and edited a Python file and produced a final answer in 32 seconds. All three requests returned HTTP 200 event streams. An independent VM applied the patch and verified the result with exit code 0. A simulated eight-minute active stream also completed, while stalls and cancellation stopped without automatic replay.

[Reproduction commands and task sources](../training/benchmark/README.md) · [Training implementation](glimmer-lora.md)
