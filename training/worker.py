"""One local, offline adapter update over reviewed text. Only Martyn starts this worker."""
from collections import defaultdict
from hashlib import sha256
from pathlib import Path
from statistics import fmean, pstdev
import json
import math
import os
import sys


SAGE = {"sage_" + role for role in ("planner", "solver", "challenger", "critic")}
GRAPH = [
    {"graph_1_1", "graph_2_1", "graph_output"},
    {"graph_1_1", "graph_1_2", "graph_2_1", "graph_2_2", "graph_output"},
    {"graph_1_1", "graph_1_2", "graph_2_1", "graph_2_2", "graph_3_1", "graph_3_2", "graph_output"},
]
ADAPTERS = {"default"} | SAGE | GRAPH[-1]


def progress(stage):
    print("MARTYN_PROGRESS: " + stage, file=sys.stderr, flush=True)


def stop(message):
    sys.exit("MARTYN_TRAINER: " + message)


def rows(path):
    with path.open(encoding="utf8") as stream:
        result = [json.loads(line) for line in stream]
    if any(row["adapter"] not in ADAPTERS for row in result):
        stop("Invalid adapter in the selected dataset.")
    return result


def next_nodes(available, inherited):
    """Grow by one complete stage only, keeping the inherited core frozen during growth."""
    core = inherited & GRAPH[-1]
    for stage in GRAPH:
        if core < stage and stage <= (available | core):
            return stage - core
    return core & available


def advantages(rows, ema):
    """Offline estimates on logged terminal rewards, never model self-ratings."""
    scores = [0.0] * len(rows)
    by_role = defaultdict(list)
    for index, row in enumerate(rows):
        name = row["adapter"]
        reward = float(row.get("passed", True))
        if name in SAGE:
            by_role[name].append((index, reward))
        elif name in GRAPH[-1]:
            baseline = ema.get(name, 0.5)
            scores[index] = reward - baseline
            ema[name] = 0.9 * baseline + 0.1 * reward
    # Shared task baseline, then scale within each role. No contrast => ordinary SFT.
    for items in by_role.values():
        grouped = defaultdict(list)
        for index, reward in items:
            grouped[rows[index]["group"]].append(reward)
        centered = [reward - fmean(grouped[rows[index]["group"]]) for index, reward in items]
        scale = pstdev(centered)
        if scale > 1e-6:
            for (index, _), value in zip(items, centered):
                scores[index] = max(-2.0, min(2.0, value / scale))
    return scores


def main(base, job, previous):
    os.umask(0o077)
    if not base.is_dir() or not (base / "config.json").is_file() or not any(base.glob("*.safetensors")):
        stop("Choose a local Transformers causal model directory with config.json and safetensors weights.")
    try:
        import torch
        from peft import LoraConfig, TaskType, get_peft_model
        from peft.utils.save_and_load import set_peft_model_state_dict
        from safetensors.torch import load_file
        from transformers import AutoModelForCausalLM, AutoTokenizer
    except ImportError:
        stop("The Python environment needs torch, transformers, safetensors and peft.")
    samples = rows(job / "samples.jsonl")
    feedback = rows(job / "feedback.jsonl")
    benchmark = rows(job / "holdout.jsonl")
    if not samples or not benchmark or {row["group"] for row in benchmark} & {row["group"] for row in samples + feedback}:
        stop("Training and evaluation must contain separate tasks.")
    signature = sha256(str(base.resolve()).encode() + (base / "config.json").read_bytes())
    for path in sorted(base.glob("*.safetensors")):
        signature.update(f"{path.name}:{path.stat().st_size}:{path.stat().st_mtime_ns}".encode())
    inherited, ema = set(), {}
    if previous:
        meta = json.loads((previous / "martyn.json").read_text(encoding="utf8"))
        inherited, ema = set(meta["adapters"]), meta["ema"]
        if meta["base"] != signature.hexdigest() or not inherited <= ADAPTERS:
            stop("The saved adapter requires the original local backbone.")
    available = {item["adapter"] for item in samples}
    active = (available - GRAPH[-1]) | next_nodes(available, inherited)
    training = [row for row in samples + feedback if row["adapter"] in active]
    if not training:
        stop("Supply all nodes of the next graph stage, or a verified single-agent solution.")
    # Include a control for every updated adapter even if the pinned set has only
    # general cases. These extra probes cannot substitute for a solved primary case.
    controls = sorted(active - {row["adapter"] for row in benchmark})
    reference_case = next((row for row in benchmark if row["adapter"] == "default"), benchmark[0])
    benchmark.extend({**reference_case, "adapter": name} for name in controls)
    torch.manual_seed(0)
    device = "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"
    tokenizer = AutoTokenizer.from_pretrained(base, local_files_only=True, trust_remote_code=False)
    backbone = AutoModelForCausalLM.from_pretrained(
        base, local_files_only=True, trust_remote_code=False, use_safetensors=True,
        torch_dtype=torch.float32 if device == "cpu" else torch.float16,
    ).to(device)
    backbone.config.use_cache = False

    def config():
        return LoraConfig(r=8, lora_alpha=16, lora_dropout=0.0, bias="none",
                          task_type=TaskType.CAUSAL_LM, target_modules="all-linear")

    model = get_peft_model(backbone, config())
    names = active | inherited | {"default"}
    for name in sorted(names - {"default"}):
        model.add_adapter(name, config())
    if previous:
        for name in sorted(inherited):
            folder = previous if name == "default" else previous / name
            state = load_file(str(folder / "adapter_model.safetensors"))
            set_peft_model_state_dict(model, state, adapter_name=name)

    def batch(item):
        task = item["prompt"]
        if tokenizer.chat_template:
            prompt = tokenizer.apply_chat_template([{"role": "user", "content": task}],
                                                   tokenize=False, add_generation_prompt=True)
            context = tokenizer.encode(prompt, add_special_tokens=False)
        else:
            context = tokenizer.encode("User: " + task + "\nAssistant:")
        target = tokenizer.encode(item["answer"], add_special_tokens=False)
        if tokenizer.eos_token_id is not None:
            target.append(tokenizer.eos_token_id)
        limit = min(2048, getattr(backbone.config, "max_position_embeddings", 2048))
        if not context or not target or len(context) + len(target) > limit:
            stop(f"Choose shorter examples. This backend needs nonempty sequences of at most {limit} tokens.")
        ids = torch.tensor([context + target], device=device)
        return ids, len(context)

    def scores(item):
        ids, start = batch(item)
        logits = model(input_ids=ids).logits[0, start - 1:-1].float()
        answer = ids[0, start:]
        # Exact greedy match, including EOS. The first wrong token invalidates the entire answer.
        return torch.nn.functional.cross_entropy(logits, answer), (logits.argmax(-1) == answer).all()

    @torch.no_grad()
    def evaluate():
        model.eval()
        results = []
        for row in benchmark:
            name = row["adapter"]
            model.set_adapter(name if name in names else "default")
            loss, exact = scores(row)
            results.append({"loss": loss.item(), "exact": exact.item()})
        return results

    progress("Evaluating the baseline")
    before = evaluate()
    weights = advantages(training, ema)
    # Separate adapters, one optimizer step per task. Only completed model turns are scored.
    trainable = [p for name, p in model.named_parameters() if "lora_" in name]
    optimizer = torch.optim.AdamW(trainable, lr=5e-5, weight_decay=0)
    tasks = defaultdict(list)
    for row, advantage in zip(training, weights):
        tasks[row["group"]].append((row, advantage))
    model.train()
    for index, task in enumerate(tasks.values(), 1):
        progress(f"Training · task {index} of {len(tasks)}")
        optimizer.zero_grad(set_to_none=True)
        for row, advantage in task:
            model.set_adapter(row["adapter"])
            loss, _ = scores(row)
            # Logged policies can differ from the backbone. Constrain signed updates to
            # a small correction to supervised likelihood, with a frozen-reference penalty.
            objective = float(row.get("passed", True)) * loss
            if advantage:
                with torch.no_grad(), model.disable_adapter():
                    reference, _ = scores(row)
                objective = objective + 0.2 * advantage * loss + 0.02 * (loss - reference).square()
            (objective / len(task)).backward()
        torch.nn.utils.clip_grad_norm_(trainable, 1.0, error_if_nonfinite=True)
        optimizer.step()
    progress("Checking the adapter on held-out examples")
    after = evaluate()
    if not all(math.isfinite(item["loss"]) for item in before + after):
        stop("The candidate produced a non-finite loss.")
    output = job / "adapter"
    model.save_pretrained(output, safe_serialization=True, save_embedding_layers=False)
    manifest = {"base": signature.hexdigest(), "adapters": sorted(names), "updated": sorted(active), "ema": ema}
    (output / "martyn.json").write_text(json.dumps(manifest), encoding="utf8")
    print(json.dumps({"before": before, "after": after, "controls": controls}))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]) if sys.argv[3] else None)
