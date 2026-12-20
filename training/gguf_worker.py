"""Offline multi-layer rank-8 adapter training for the local Glimmer GGUF."""
from collections import defaultdict
from hashlib import sha256
from pathlib import Path
import json
import os
import sys


# -I excludes the script directory. Import shared policy only from the bundled
# training directory, never from the current job or an environment search path.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from worker import ADAPTERS, GRAPH, advantages, next_nodes, progress, rows, stop

try:
    import gguf
    import numpy as np
    from gguf_llama import ARCH, open_model
    import mlx.core as mx
    from glimmer_layers import ALPHA, PROJECTIONS, RANK, Decoder
except ImportError:
    stop("Glimmer needs numpy, gguf, Jinja2 and Apple MLX. See docs/glimmer-lora.md.")


def adapter_path(root, name):
    return (root if name == "default" else root / name) / "adapter.gguf"


def write_adapter(path, params):
    path.parent.mkdir(parents=True, exist_ok=True)
    writer = gguf.GGUFWriter(path, ARCH)
    try:
        writer.add_type("adapter")
        writer.add_string("adapter.type", "lora")
        writer.add_float32("adapter.lora.alpha", ALPHA)
        for key, (a, b) in params.items():
            writer.add_tensor(key + ".lora_a", np.asarray(a))
            writer.add_tensor(key + ".lora_b", np.asarray(b))
        writer.write_header_to_file()
        writer.write_kv_data_to_file()
        writer.write_tensors_to_file()
    finally:
        writer.close()


def cross_entropy(logits, labels):
    """Negative log likelihood under the serialized llama.cpp model."""
    shifted = logits - logits.max(axis=1, keepdims=True)
    target = shifted[np.arange(len(labels)), labels]
    total = np.exp(shifted, out=shifted).sum(axis=1, dtype=np.float64)
    return float((np.log(total) - target).mean())


def minibatches(examples):
    # Keep small interactive updates sequential. Larger runs reuse one
    # dequantization across up to four tasks within the activation budget.
    examples = [item for item in examples if item[2]]
    if len(examples) == 1:
        examples *= 2
    if len(examples) < 12:
        return [[row] for row in examples]
    rng = np.random.default_rng(0)
    rng.shuffle(examples)
    groups = []
    batch, width = [], 0
    for row in examples:
        length = len(row[0]) + len(row[1]) - 1
        if batch and (len(batch) == 4 or max(length, width) * (len(batch) + 1) > 1280):
            groups.append(batch)
            batch, width = [], 0
        batch.append(row)
        width = max(width, length)
    if batch:
        groups.append(batch)
    return groups


def optimize(decoder, params, examples, name):
    # Per-role Adam moments stay local to this job. The first step changes B,
    # so make a second pass for a single example to train both factors.
    initial = dict(params)
    moments = {}
    losses = []
    steps = 0
    batches = minibatches(examples)
    for index, batch in enumerate(batches, 1):
        progress(f"Training {name} · {decoder.layers} layers · batch {index} of {len(batches)}")
        loss, grads = decoder.batch_gradients(params, batch)
        norm = mx.sqrt(sum(mx.sum(g * g) for pair in grads.values() for g in pair)).item()
        if not np.isfinite(loss) or not np.isfinite(norm) or not norm:
            stop("Non-finite or missing Glimmer gradients. Candidate discarded.")
        losses.append(loss)
        steps += 1
        scale = 1.0 / max(1.0, norm)
        for key in params:
            updated = []
            for side, (p, g) in enumerate(zip(params[key], grads[key])):
                m, v = moments.get((key, side), (0, 0))
                g = g * scale
                m = 0.9 * m + 0.1 * g
                v = 0.999 * v + 0.001 * (g * g)
                direction = (m / (1 - 0.9 ** steps)) / (mx.sqrt(v / (1 - 0.999 ** steps)) + 1e-8)
                updated.append(p - 5e-5 * direction)
                moments[key, side] = m, v
            params[key] = tuple(updated)
        mx.eval(list(params.values()), list(moments.values()))
    changes = {key: [mx.linalg.norm(new - old) for new, old in zip(params[key], initial[key])]
               for key in params}
    mx.eval(list(changes.values()))
    measured = {key: [x.item() for x in pair] for key, pair in changes.items()}
    if not steps or any(not np.isfinite(delta) or delta <= 0 for pair in measured.values() for delta in pair):
        stop("An adapter projection did not update both factors. Candidate discarded.")
    return {"steps": steps, "batchSizes": list(map(len, batches)), "losses": losses, "deltaNorms": measured}


def evaluate(model, benchmark, paths, names):
    # Always use llama.cpp for both passes, including the actual serialized LoRA.
    results = []
    for item in benchmark:
        name = item["adapter"] if item["adapter"] in names else "default"
        model.select(paths.get(name))
        loss, exact = 0.0, True
        for logits, labels, count in model.blocks(item):
            loss += cross_entropy(logits, labels) * len(labels) / count
            exact = exact and bool(np.array_equal(logits.argmax(axis=1), labels))
        if not np.isfinite(loss):
            stop("Glimmer produced a non-finite evaluation loss.")
        results.append({"loss": loss, "exact": exact})
    return results


def main(base, job, previous):
    os.umask(0o077)
    if not base.is_absolute() or not base.is_file() or base.suffix.lower() != ".gguf":
        stop("Choose a local Muse Glimmer GGUF file.")
    samples = rows(job / "samples.jsonl")
    feedback = rows(job / "feedback.jsonl")
    benchmark = rows(job / "holdout.jsonl")
    if not samples or not benchmark or {r["group"] for r in benchmark} & {r["group"] for r in samples + feedback}:
        stop("Training and evaluation must contain separate tasks.")
    stat = base.stat()
    signature = sha256(f"{base.resolve()}:{stat.st_size}:{stat.st_mtime_ns}".encode()).hexdigest()
    inherited, ema = set(), {}
    if previous:
        meta = json.loads((previous / "martyn.json").read_text(encoding="utf8"))
        inherited, ema = set(meta["adapters"]), meta["ema"]
        if meta["base"] != signature or not inherited <= ADAPTERS or "default" not in inherited:
            stop("The saved adapter requires the original local Glimmer backbone.")
    available = {r["adapter"] for r in samples}
    active = (available - GRAPH[-1]) | next_nodes(available, inherited)
    if not active:
        stop("Supply all nodes of the next graph stage, or a verified single-agent solution.")
    names = active | inherited | {"default"}
    controls = sorted(active - {r["adapter"] for r in benchmark})
    reference = next((r for r in benchmark if r["adapter"] == "default"), benchmark[0])
    benchmark.extend({**reference, "adapter": name} for name in controls)
    training = [r for r in samples + feedback if r["adapter"] in active]
    tasks = defaultdict(list)
    for item, weight in zip(training, advantages(training, ema)):
        tasks[item["adapter"]].append((item, weight))
    output = job / "adapter"
    old = {name: adapter_path(previous, name) for name in inherited}
    new = {name: adapter_path(output, name) for name in names}
    updates = {}
    library = Path(os.environ.get("MARTYN_TRAINER_LLAMA", ""))
    # Never keep the evaluation context and MLX training activations live together.
    with open_model(base, library) as model:
        progress("Evaluating the Glimmer baseline")
        before = evaluate(model, benchmark, old, names)
        batches = {name: [(*model.tokens(row), float(row.get("passed", True)) + 0.2 * advantage)
                          for row, advantage in examples] for name, examples in tasks.items()}
    decoder = Decoder(base)
    for name in sorted(names):
        params = decoder.initialize(old.get(name))
        if name in active:
            updates[name] = optimize(decoder, params, batches[name], name)
        write_adapter(new[name], params)
        del params
        mx.clear_cache()
    manifest = {"base": signature, "adapters": sorted(names), "updated": sorted(active), "ema": ema,
                "rank": RANK, "alpha": ALPHA, "layers": decoder.layers, "targets": [*PROJECTIONS, "output"],
                "learningRate": 5e-5, "lossMask": "answer-and-eot", "updates": updates}
    del decoder
    progress("Reloading the saved adapter and checking held-out examples")
    with open_model(base, library) as model:
        after = evaluate(model, benchmark, new, names)
    (output / "martyn.json").write_text(json.dumps(manifest), encoding="utf8")
    coverage = {"layers": manifest["layers"], "rank": RANK, "projections": len(updates[sorted(active)[0]]["deltaNorms"]),
                "steps": sum(report["steps"] for report in updates.values())}
    print(json.dumps({"before": before, "after": after, "controls": controls, "coverage": coverage}, allow_nan=False))


if __name__ == "__main__":
    try:
        main(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]) if sys.argv[3] else None)
    except (OSError, ValueError) as error:
        stop(str(error))
