# Local adapter training

Use **Prepare** on selected verified runs to inspect the examples before deciding whether to train. This step needs only Martyn. The report gives the output directory in the app profile under `.ide-agent/training`. Files can contain proprietary prompts and answers. Review them before reuse. The credential filter catches common formats only.

## Glimmer GGUF

The [Glimmer worker](../docs/glimmer-lora.md) trains rank-8 LoRA on all 52 decoder layers and the output projection using MLX on Apple silicon. The [coding benchmark](benchmark/README.md) runs generated code in offline Linux VMs. The [Overnight guide](../docs/agent-runtime.md#overnight-on-macos) covers scheduling, evaluation and automatic loading for the next managed run. The default adapter is a llama.cpp-compatible `adapter.gguf`. Glimmer can additionally [require a coding gain](benchmark/README.md#require-a-coding-gain-in-martyn) before promotion in both Local training and Overnight.

## Running a Transformers update

1. Choose short, exact-answer evaluation cases in the IDE. Select at least one different successful task. With no pins, select at least two distinct successful tasks so the trainer can hold out entire tasks, including their retries and agent roles.
2. To train, supply a trusted, existing Python environment with PyTorch, Transformers, PEFT and safetensors, plus a local Transformers causal language model directory with its tokenizer, `config.json` and safetensors weights. The model must support standard Transformers loading and PEFT all-linear LoRA. A GGUF file or an inference URL alone cannot be trained this way.
3. Set the two absolute paths in the environment that launches Martyn. For a local development launch from this repository, use the following with your own paths.

```sh
MARTYN_TRAINER_PYTHON=/absolute/path/to/venv/bin/python \
MARTYN_TRAINER_MODEL=/absolute/path/to/local-model \
npm start
```

4. Select **Train** for those runs. Martyn starts its bundled worker once with Python isolated mode, local-only model loading and Hugging Face offline mode. The worker chooses CUDA, then Apple MPS, then CPU. Allow space for the entire backbone and activations. Training has a two-hour limit and a maximum of 2,048 tokens per combined prompt and answer. Oversized examples stop the update. No dependency installer, remote training service or model download is involved.

The worker treats all examples as text. It never executes generated code, test commands or model-provided scripts. It uses the trusted Python runtime on the host and does not provide OS-level process isolation. Use only trusted local packages and models. No key, provider URL or executable path is accepted from a chat or trajectory.

## What is learned

- `samples.jsonl` contains verified responses and programmatically derived routing and correction pairs. `report.json` describes domain coverage, direct attempts, failures, generated counts and answer diversity. The selection method adapts [ANDES](https://arxiv.org/abs/2606.01279) and [Adapting While Learning](https://arxiv.org/abs/2411.00412) to local activity. It prioritizes weak domains, rotates among them, deduplicates prompts and emits a tool decision only if a successful trace demonstrates it. It does not invent code solutions or run an open-ended synthetic data search.
- `feedback.jsonl` contains failed role examples paired with successful tasks. A [SAGE](https://arxiv.org/abs/2603.15255) role gets a separate adapter. Logged outcomes are centered per task and scaled by role. Without a contrasting outcome the update uses supervised training only.
- [NeuroMAS](https://github.com/haoranlustat/NeuroMAS) nodes share the frozen backbone. A moving reward baseline is persisted per node. Supply complete node traces for the next stage. Successful training can progress from three to five to seven nodes, one stage per update. During expansion inherited nodes stay frozen.
- These are offline, reward-weighted updates on recorded data. They do not reproduce the papers’ on-policy multi-agent reinforcement learning. The [expanded coding experiment](../docs/glimmer-expanded-results.md) measured the default adapter separately on executable tasks.

## Evaluation and rollback

`holdout.jsonl` lists evaluation targets. The first completed evaluation fixes the benchmark for that project, model path and pin set. A change to the pins or model path starts a new baseline. An adapter missing a role-specific test also receives a general control. `evaluation.json` shows exact greedy next-token agreement through the answer and end token, and mean answer cross-entropy. These are text checks. They do not rerun repository tests.

Acceptance requires at least one exact primary answer, no lost solved cases, no worse control loss, no increase in mean loss and an improvement in exact count or mean loss. A rejection or failure leaves the earlier checkpoint selected. Only a passing candidate advances `current.json` by an atomic rename. The pointer also records the prior job. Later updates resume that accepted adapter. Interactive chats keep their selected models. Managed Glimmer loads the accepted default adapter on its next run. **Roll back adapter** restores the previous selection. For Transformers, use an accepted job’s `adapter/` directory with a compatible local PEFT runner. Named adapters are in its subdirectories.
