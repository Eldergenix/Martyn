# Multi-layer Glimmer LoRA

Martyn trains rank-8 adapters on all 52 decoder layers of a local Muse Glimmer 1.5 Q4_K_M GGUF. Each layer updates query, key, value, attention gate, attention output and the three SwiGLU projections. A separate update covers the output vocabulary projection. This gives 417 trainable matrix pairs per adapter. Original weights, embeddings and normalization parameters stay frozen. The worker reads the GGUF directly and saves a separate llama.cpp adapter.

See the [40-function training results](glimmer-expanded-results.md) for the new held-out comparison and the [eight-function experiment](local-model-coding-results.md) for earlier scores.

## Local setup

Use Apple silicon with Metal, an existing Python 3.12, a trusted Glimmer Q4_K_M model and the full 64-bit llama.cpp **b13489** build. The Python binding checks the build before using the version-specific [C interface](https://github.com/ggml-org/llama.cpp/blob/b13489/include/llama.h). The worker uses MLX to differentiate through the frozen decoder and llama.cpp to evaluate the saved adapter.

From the checkout, create the environment if it does not exist, then install the training packages into it.

```sh
uv venv .build/gguf-python --python 3.12 --no-python-downloads
uv pip install --python .build/gguf-python/bin/python numpy==2.5.5 gguf==0.19.0 Jinja2==3.1.6 mlx==0.33.0
npm start -- --isolated-profile
```

A development checkout can use the environment above and an installation under `~/Library/Application Support/Nullwright/gguf` containing one matching model and the `llama-b13489` runtime. When multiple models match or the paths differ, export the following before starting Martyn.

```sh
export MARTYN_TRAINER_PYTHON="$PWD/.build/gguf-python/bin/python"
export MARTYN_TRAINER_MODEL="/absolute/path/to/Muse-Glimmer-1.5-30B-Uncensored-Q4_K_M.gguf"
export MARTYN_TRAINER_LLAMA="/absolute/path/to/llama-b13489/libllama.dylib"
```

In **Agents → Learning → Pinned checks**, add independent prompts with exact expected answers. In **Local training**, select completed verified runs and choose **Train locally**. For scheduled training see [Overnight](agent-runtime.md#overnight-on-macos). Choose short tasks. The limit of 2,048 tokens includes the template, the answer and the end of turn. Avoid running a second large model at the same time. Each role adapter needs separate storage.

## How the update works

- [The MLX decoder](../training/glimmer_layers.py) mirrors the [Glimmer text graph](https://github.com/ggml-org/llama.cpp/blob/b13489/src/models/muse-glimmer.cpp), including local rotary positions, grouped-query attention, learned gates, pre/post norms and the capped output. It decodes Q4_K and Q6_K blocks to temporary half-precision matrices. The context limit fits in one local attention window.
- The worker retains residual activations and reconstructs one layer at a time during the backward pass. [MLX vector-Jacobian products](https://ml-explore.github.io/mlx/build/html/python/_autosummary/mlx.core.vjp.html) propagate gradients through every preceding layer. This trades additional computation for lower peak memory.
- Training uses the low-effort template. Prompt tokens and the public answer header provide context. The loss covers the verified answer and end token. Private reasoning is excluded. The optimizer uses Adam, gradient clipping, learning rate 0.00005 and LoRA alpha 16. Single-example jobs take two steps so both factors can change. Previous compatible head-only adapters can seed a first multi-layer update.
- For 12 or more nonzero-weight examples on an adapter, the worker shuffles with a fixed seed and groups up to four examples into one optimizer step. It limits each group to 1,280 padded positions, processing longer examples individually. Each function has its own [causal attention](https://ml-explore.github.io/mlx/build/html/python/_autosummary/mlx.core.fast.scaled_dot_product_attention.html) and positions starting at zero. The loss averages within each answer before averaging across tasks, retaining signed role weights. This reuses the decoded matrices while limiting memory. A batch gives fewer optimizer steps per epoch than updating once per example.
- Baseline and candidate scores come from separate llama.cpp contexts. Changing adapters invalidates the attention cache. Pinned checks compare exact tokens and mean answer loss in the public answer channel. The [coding benchmark](../training/benchmark/README.md#require-a-coding-gain-in-martyn) can also require a new executable pass. The [promotion rules](../training/README.md) leave the prior selection in place on failure or rejection.

## Inspect a job

`adapter/adapter.gguf` is the default adapter. Named roles use `adapter/<role>/adapter.gguf`. The `adapter/martyn.json` manifest records the base identity, trained layers, projections, steps, batch sizes, batch losses and measured changes in each factor. Missing, zero or non-finite updates stop training. The trainer writes `evaluation.json` with scores and the promotion decision. A managed run loads the accepted default adapter for that project, model and pin set. **Roll back adapter** restores the prior selection.

## Managed inference

Use [paired activation](../training/benchmark/README.md#activate-a-verified-adapter-on-both-glimmer-backbones) after training. In **Chat → Choose model → More models**, search for **Glimmer**. The same choices appear in Agents and Overnight.

- **GGUF + LoRA** starts the local llama.cpp server. Martyn verifies the reported adapter path and scale.
- **ExecuTorch + LoRA** reads the [Metal INT4 PTE](https://huggingface.co/meta-models/Muse-Glimmer-1.5-30B-ExecuTorch) through [the MLX worker](../training/glimmer_pte.py). The installed native Muse executable has no GGUF sidecar option. The worker computes the full floating-point residual on the original quantized matrices at every layer and on the vocabulary projection. It checks the [ET12 named data layout](https://github.com/pytorch/executorch/blob/main/schema/program.fbs), tensor shapes and adapter checksum. Martyn verifies the loaded checksum, scale and pair count before sending a prompt. Activation records the strength used in the paired tests. Every later PTE candidate uses that same strength.

The PTE path uses the cached `e290bb1556dce9ffc4d90b19ee819ea3b5ad89f9/metal-int4-text/model.pte` and the tokenizer, streaming parser and tool protocol from `~/Applications/Muse Glimmer 1.5/.venv/lib/python3.12/site-packages`. It serves text with greedy decoding and an 8,192-token context. It does not offer the native worker’s speculative decoding, visual inputs or cross-request cache. Each managed server holds the trainer lock for its lifetime. Opening a model can take tens of seconds.

### Overnight learning

A verified project run trains on the GGUF backbone starting with the selected adapter. A project checkpoint is scoped to the installed version, model, folder and pinned prompts. A candidate that clears the text gate must preserve all protected VM passes on both backbones. Each generation uses one attempt. A changed protocol, missing worker or partial result blocks promotion. A rejected candidate leaves the previous selection in place. Use **Learning → Roll back adapter** to return to the parent checkpoint or the installed seed.

The protected results include the original, development and held-out GGUF sets and the original and held-out PTE sets. Once used for promotion, these cases are regression tests. Use new tasks for claims about future generalization. Regular endpoints and the separately installed Martyn application retain their own configuration.
