# Martyn coding holdout

[cases.json](cases.json) contains ten Python function tasks drawn from Martyn's TypeScript implementation. Each task isolates a behavior that has observable edge cases. The tasks exercise code generation. They do not measure repository navigation, framework integration, or agent tool use.

## Scoring

Keep the case file fixed for a paired comparison. Supply only each `prompt` and `signature` with the same Python instructions, generation limits, decoding settings and output extraction rules. Keep the cases, assertions and model attempts out of training data and prompt tuning. If a score informs a training change, subsequent runs on those cases are regression checks. Reserve new tasks for independent confirmation.

For each task take the first completion and run its function against the corresponding `tests` script in a fresh offline sandbox. Use Python 3 with the standard library and assertions enabled. Give a task one point only if the whole assertion script completes successfully. Count malformed, truncated or failing solutions as failures. Report inference and sandbox failures separately so an unavailable service cannot appear to improve coding ability.

The suite has 65 assertions. Pass@1 is the number of passing tasks divided by ten. Report individual gains and regressions alongside the total. A single changed result moves the score by ten percentage points. The tests receive only the function, so their own imports and fixtures cannot supply missing globals to generated code.

## Source behaviors

| Case | Martyn source | Scope of the Python task |
| --- | --- | --- |
| `route` | [agentWorkflow.ts, route](../../source/electron-main/nullwright/agentWorkflow.ts#L33) | Split recipient sections and handle duplicates, malformed routing and fallback. |
| `topics` | [agentWorkflow.ts, questions](../../source/electron-main/nullwright/agentWorkflow.ts#L47) | Parse the manager's plan and deduplicate entries after truncation. |
| `blockers` | [agentSession.ts, update](../../source/electron-main/nullwright/agentSession.ts#L41) | Validate a dependency edit on an existing graph, excluding task status rules. |
| `call-key` | [harness.ts, callKey](../../source/electron-main/nullwright/harness.ts#L63) | Serialize nested tool inputs deterministically with ASCII keys and integer numbers. |
| `polling` | [harness.ts, PollBreaker](../../source/electron-main/nullwright/harness.ts#L158) | Track idle rounds given normalized outputs and blocked repeats. |
| `lesson-diff` | [agentLearning.ts, difference](../../source/electron-main/nullwright/agentLearning.ts#L47) | Show line changes, preserve an unchanged revision's diff and handle removal. |
| `stream` | [replyStream.ts, readReply](../../source/electron-main/nullwright/replyStream.ts#L47) | Assemble interleaved argument chunks and validate call identities after transport parsing. |
| `transcript` | [history.ts, transcript](../../frontend/src/bounty/chat/history.ts#L49) | Select complete pairs under a parameterized character budget and a fixed turn cap. |
| `hunk` | [DiffSummary.tsx, readHunk](../../frontend/src/bounty/chat/DiffSummary.tsx#L31) | Validate body counts given the ranges from a parsed diff header. |
| `citations` | [literatureReview.ts, citationCheck](../../frontend/src/bounty/chat/literatureReview.ts#L46) | Count referenced sources and list invalid numbers in encounter order. |

## Require a coding gain in Martyn

In **Agents → Learning → Local training** select **Require a coding gain with no regressions** before choosing **Train locally**. For a schedule, select the same option below **Train a LoRA adapter** in **Overnight**. This option needs the local Glimmer GGUF, its matching `llama-server` and the [Linux VM pool](../../docs/agent-vm.md). It adds twenty generations, each checked in a fresh guest.

Without an installed selection, Martyn runs the previous accepted default adapter or base model, trains, then runs the candidate. With a [verified selection](#activate-a-verified-adapter-on-both-glimmer-backbones), it reuses the previous paired results and requires every protected pass to survive on each active model, even if the additional gain option is off. It uses separate processes and private Unix sockets. The result directory includes `coding-before.json`, `coding-after.json` and a summary in `evaluation.json`. The prior checkpoint stays selected unless both the text checks and the executable comparison pass. A previously perfect score cannot improve. Use the default text checks alone when you do not want this requirement.

## Run a paired comparison

Use a prepared [VM pool](../../docs/agent-vm.md), the [Glimmer environment](../../docs/glimmer-lora.md) and an installed local `muse-inference` with cached Glimmer 1.5 weights. Run from Martyn-main. Set the three absolute `MARTYN_TRAINER_*` paths in the Glimmer guide. Use an unused output directory. Each phase starts its own offline server on loopback port 18447 or 18448 and stops it on exit. Keep other large local models closed to leave room for the benchmark.

```sh
out="$PWD/.build/coding-comparison"
node training/benchmark/run.mjs --runtime executorch --out "$out/exec-before.json"
node training/benchmark/run.mjs --runtime gguf --out "$out/gguf-before.json"
node training/benchmark/train.mjs "$out/training"
candidate="$(node -p 'require(process.argv[1]).directory' "$out/training/result.json")/adapter/adapter.gguf"
node training/benchmark/run.mjs --runtime gguf --adapter "$candidate" --before "$out/gguf-before.json" --out "$out/gguf-after.json"
node training/benchmark/assess.mjs "$out/training" "$out/gguf-before.json" "$out/gguf-after.json"
node training/benchmark/run.mjs --runtime executorch --before "$out/exec-before.json" --out "$out/exec-after.json"
```

The trainer verifies all [independent example solutions](examples.json) in Linux VMs. It sends eight functions to the same local trainer as the desktop. Three other functions are reserved for answer loss and exact token checks. It saves a candidate in the benchmark directory even on evaluation rejection. No change to the IDE profile is made. Testing a rejected candidate measures its behavior without activating it.

The executable decision in `coding-evaluation.json` requires the trainer's text checks to pass, at least one newly solved task and no lost passes. The tool checks the adapter identity, task order, matching protocols and scale before comparing. A failed or flat comparison rolls back the text-only selection in the benchmark profile. The earlier `result.json` and `evaluation.json` describe the text stage. The desktop option above makes both decisions before any selection changes.

Each comparison uses a fixed order, temperature zero, low reasoning effort, an 8,192-token context and a 768-token completion cap including reasoning. The runner strips a single surrounding Python code fence and otherwise grades the returned source unchanged. It records public source, exit status, token counts, finish reason and request duration. Duration excludes VM startup, grading and model loading. Reusing a result path resumes saved attempts if the inputs match. Inspect the adjacent server logs before retrying an interrupted request.

ExecuTorch uses the original Metal export in both phases and serves as a control. Only the GGUF candidate receives LoRA. The loader must report exactly the requested adapter at scale 1. No prompts, code or results go to remote providers. A ten-case comparison can identify a specific change on this suite. It cannot establish a general coding-quality gain.

## Expanded coding experiment

The [expanded results](../../docs/glimmer-expanded-results.md) measure whether Glimmer can learn Martyn’s data formats and still solve the original programming tasks. It uses one frozen base and one saved GGUF adapter, with the same generation settings throughout. The [evaluation design](https://developers.openai.com/api/docs/guides/evaluation-best-practices) separates iteration from final measurement.

| Split | Functions | Use |
| --- | ---: | --- |
| Training | 40 | Eight earlier utilities plus 16 [journal functions](dataset/journal.json) and 16 [record and lesson functions](dataset/records.json) |
| Validation | 3 | Greedy token agreement and answer loss from the [original examples](examples.json) |
| Development | 6 | [Executable checks](dataset/development.json) for choosing a candidate |
| Regression | 10 | [Original suite](cases.json) with all previous passes protected |
| Held out | 12 | [Final comparison](dataset/heldout.json) after candidate selection |

The new programming exercises are based on Martyn source and use constructed examples of its JSON structures. They contain no user logs. Schema-dependent prompts ask for utilities a contributor familiar with Martyn could write. These tasks intentionally share the project API with training. The four self-contained final tasks measure transfer beyond that API. Each case links to its source using a repository-relative path.

The trainer checks for duplicate IDs, signatures, prompts, tests and solutions across splits. It verifies the training and validation solutions in offline VMs. Reference answers and assertions stay out of inference prompts. Imported reference code has no tool telemetry, so it cannot train the tool router to skip verification.

Run these commands from Martyn-main with the same environment as above. Keep the two large runtimes sequential. The original ten-task checkbox in the desktop keeps its existing scope. The expanded protocol is available from the checkout.

```sh
out="$PWD/.build/expanded-coding"
node training/benchmark/run.mjs --runtime gguf --suite development --out "$out/dev-base.json"
node training/benchmark/train.mjs "$out/training" --expanded
candidate="$(node -p 'require(process.argv[1]).directory' "$out/training/result.json")/adapter/adapter.gguf"
node training/benchmark/run.mjs --runtime gguf --suite development --adapter "$candidate" --before "$out/dev-base.json" --out "$out/dev-adapter.json"
node training/benchmark/run.mjs --runtime gguf --out "$out/original-base.json"
node training/benchmark/run.mjs --runtime gguf --adapter "$candidate" --before "$out/original-base.json" --out "$out/original-adapter.json"
```

Choose the candidate using validation, development and regression results. Keep the protocol, cases, settings and selected adapter fixed for the final comparison. An existing complete original baseline is reusable only when the protocol matches. Once a final result informs a training decision, that set becomes development data and an independent claim needs a fresh set.

```sh
node training/benchmark/run.mjs --runtime gguf --suite heldout --out "$out/fresh-base.json"
node training/benchmark/run.mjs --runtime gguf --suite heldout --adapter "$candidate" --before "$out/fresh-base.json" --out "$out/fresh-adapter.json"
node training/benchmark/run.mjs --runtime executorch --suite heldout --out "$out/fresh-control.json"
node training/benchmark/assess.mjs "$out/training" "$out/original-base.json" "$out/original-adapter.json" \
  "$out/dev-base.json" "$out/dev-adapter.json" "$out/fresh-base.json" "$out/fresh-adapter.json"
```

The final decision in `coding-evaluation.json` requires the text checks, a new pass on the held-out set and no lost passes across all three executable suites. The original GGUF, the user's active IDE profile and running local services stay unchanged. The ExecuTorch export serves as an independent inference control.

## Activate a verified adapter on both Glimmer backbones

Run the expanded GGUF comparison above first. The built-in PTE worker expects Apple silicon, the cached Glimmer 1.5 Metal INT4 text snapshot and the Muse Glimmer 1.5 Python installation described in the [Glimmer guide](../../docs/glimmer-lora.md). Use the same local trainer environment throughout. Keep the original reports for audit.

```sh
mkdir -p "$out/paired"
for set in original heldout; do
  node training/benchmark/run.mjs --runtime pte-mlx --suite "$set" --out "$out/paired/$set-base.json" || break
  node training/benchmark/run.mjs --runtime pte-mlx --suite "$set" --adapter "$candidate" --scale 0.5 \
    --before "$out/paired/$set-base.json" --out "$out/paired/$set-adapter.json" || break
done
node training/benchmark/activate.mjs "$out/training" "$out" "$out/paired"
```

The installer reads `original`, `development` and `heldout` GGUF reports named `<suite>-base.json` and `<suite>-adapter.json`. It also accepts the expanded example's `dev` and `fresh` prefixes. Omitting the final directory requests GGUF only. A lost pass on any paired suite blocks installation. The PTE comparison uses the same decoder with and without the trained factors and checks all 417 pairs at the selected strength. The example uses 0.5. Fix the strength using only development or original regression tasks before running the held-out suite. The selection step rejects changes of strength between suites. The native `executorch` run is a separate historical control.

The versioned copy in `.build/glimmer-activation` belongs to this checkout. The desktop and login agent resolve the same selection and verify the adapter on load. Run `node training/benchmark/activate.mjs --disable` to deactivate the installed selection without deleting its files. Update existing schedules after a selection change.
