"""Supervised, all-block fine-tuning for the Glimmer 1.5 Metal INT4 export.

Learn output-channel gains for each packed projection, all four RMSNorm
vectors per block, and the final RMSNorm. Fold gains into the existing FP16
group scales. The serving graph, packed codes, and draft model stay unchanged.
"""
import ctypes
import hashlib
import json
import os
from pathlib import Path
import struct
import sys

import mlx.core as mx
import numpy as np
from jinja2.sandbox import ImmutableSandboxedEnvironment
from tokenizers import Tokenizer

WIDTH = 6656
VOCAB = 202048
# Version the layout as well as the architecture. New exports require a new
# packing and numerical compatibility check, even if they use the same names.
HEADER = "60eba757018b3fb5b3ee0ab58d88fb1f4974c0a3a58444ca37e25801a8fa1252"
NORM = "output_norm.weight"


def progress(message):
    print(json.dumps({"stage": message}), flush=True)


def segments(path):
    # ExecuTorch ET12 Program.{segments,named_data} in schema/program.fbs.
    with path.open("rb") as f:
        data = f.read(189280)
    if path.stat().st_size != 16239454976 or hashlib.sha256(data).hexdigest() != HEADER:
        raise ValueError("This Glimmer export has a different weight layout.")

    def number(fmt, pos):
        return struct.unpack_from("<" + fmt, data, pos)[0]

    def ref(pos):
        return pos + number("I", pos)

    def field(table, index):
        vtable = table - number("i", table)
        offset = 4 + 2 * index
        entry = number("H", vtable + offset) if offset < number("H", vtable) else 0
        return table + entry if entry else None

    def vector(index):
        start = ref(field(ref(0), index))
        return (ref(start + 4 + i * 4) for i in range(number("I", start)))

    base = number("Q", 24)
    ranges = []
    for item in vector(4):
        offset = field(item, 0)
        ranges.append((base + (number("Q", offset) if offset else 0), number("Q", field(item, 1))))
    result = {}
    for item in vector(7):
        start = ref(field(item, 0))
        key = data[start + 4:start + 4 + number("I", start)].decode().split("/", 1)[-1]
        if key.startswith("target."):
            index = field(item, 1)
            result[key[7:]] = ranges[number("I", index) if index else 0]
    if result[NORM] != (417332608, WIDTH * 4):
        raise ValueError("Glimmer output weights could not be identified.")
    return result


DEPTH = 52
NORMS = ("self_attn.qkv_proj_norm", "post_attn_norm", "mlp.norm", "post_ffn_norm")
# Projection name, input width, output channels. Each row has input_width/256 scales.
PROJECTIONS = (("self_attn.qkv_proj", WIDTH, 8704), ("self_attn.o_proj", 4096, WIDTH),
               ("mlp.gate_up_proj", WIDTH, 39936), ("mlp.down_proj", 19968, WIDTH))
CHANNELS = [WIDTH] * len(NORMS) + [out for _, _, out in PROJECTIONS]


class Batch:
    """Share identical prompt tokens. Attention still uses independent causal sequences."""
    def __init__(self, examples):
        size = max(len(p) + len(a) - 1 for p, a in examples)
        if size > 512 or len(examples) > 64:
            raise ValueError("Oversized training batch.")
        self.prefix = 0
        for column in zip(*(p[:-1] for p, _ in examples)):
            if len(set(column)) != 1:
                break
            self.prefix += 1
        self.stride = size - self.prefix
        self.ids = np.zeros(self.end(len(examples)), np.int32)
        self.ids[:self.prefix] = examples[0][0][:self.prefix]
        self.targets = []
        for i, (prompt, answer) in enumerate(examples):
            seq = prompt[self.prefix:] + answer[:-1]
            begin = self.end(i)
            self.ids[begin:begin + len(seq)] = seq
            pos = begin + len(prompt) - self.prefix - 1
            self.targets.append((slice(pos, pos + len(answer)), mx.array(answer)))

    def end(self, n):
        return self.prefix + n * self.stride

    def expand(self, x):
        p, d = self.prefix, x.shape[-1]
        tails = x[p:].reshape(-1, self.stride, d)
        return mx.concatenate([mx.broadcast_to(x[:p], (tails.shape[0], p, d)), tails], axis=1)

    def pack(self, x):
        return mx.concatenate([x[0, :self.prefix], x[:, self.prefix:].reshape(-1, x.shape[-1])])


class Glimmer:
    def __init__(self, path):
        self.path = path
        self.tensors = segments(path)
        self.scale = float(self.read("output_multiplier")[0])
        self.cap = float(self.read("logit_softcap")[0])
        self.qscale = 3.87  # Glimmer 1.5 normalized query multiplier

    def read(self, name, dtype="f4"):
        offset, size = self.tensors[name]
        return np.memmap(self.path, dtype, mode="r", offset=offset, shape=(size // np.dtype(dtype).itemsize,))

    def matrix(self, key, width):
        # The packaged affine quantizer uses one scale and zero point for
        # 256 consecutive values. Duplicate them for MLX's 128-wide kernel.
        codes = mx.array(self.read(key + ".codes.unsigned_int4", "u4").reshape(-1, width // 8))
        def groups(suffix):
            values = self.read(key + suffix, "f2").reshape(-1, width // 256)
            return mx.repeat(mx.array(values), 2, axis=1)
        scales = groups(".scale")
        return codes, scales, scales * groups(".offset")

    @staticmethod
    def linear(x, matrix):
        return mx.quantized_matmul(x.astype(mx.float16), *matrix, group_size=128, bits=4).astype(mx.float32)

    def embedding(self, ids):
        def table(suffix, dtype, stride):
            rows = self.read("embed_tokens." + suffix, dtype).reshape(VOCAB, WIDTH // stride)
            return mx.array(rows[ids])
        x = mx.dequantize(table("codes_int4_to_packed", "u4", 8), table("codes_int4_scales", "f4", 128),
                          table("zero_point_to_biases", "f4", 128), group_size=128, bits=4)
        return mx.fast.rms_norm(x, None, 1e-5)

    def block(self, x, layer, batch, *gains):
        prefix = f"layers.{layer}."
        scales = dict(zip((*NORMS, *(name for name, _, _ in PROJECTIONS)), gains))

        def adjust(value, key):
            return value * scales[key] if scales else value

        def norm(value, key, eps=1e-5):
            weight = mx.array(self.read(prefix + key + ".weight"))
            return mx.fast.rms_norm(value, adjust(weight, key), eps)

        def project(value, key):
            return adjust(self.linear(value, self.matrix(prefix + key, value.shape[-1])), key)

        hidden = norm(x, "self_attn.qkv_proj_norm")
        q, k, v, gate = mx.split(project(hidden, "self_attn.qkv_proj"), (4096, 4352, 4608), axis=-1)

        def heads(y):
            y = batch.expand(y)
            return y.reshape(*y.shape[:2], -1, 128).swapaxes(1, 2)

        q = mx.fast.rms_norm(heads(q), None, 1e-5) * self.qscale
        k = mx.fast.rms_norm(heads(k), None, 1e-5)
        if prefix + "self_attn.inv_freq" in self.tensors:
            q, k = (mx.fast.rope(y, 128, traditional=True, base=500000.0, scale=1.0, offset=0) for y in (q, k))
        a = mx.fast.scaled_dot_product_attention(q, k, heads(v), scale=128 ** -0.5, mask="causal")
        a = batch.pack(a.swapaxes(1, 2).reshape(q.shape[0], q.shape[2], -1)) * mx.sigmoid(gate)
        x = x + norm(project(a, "self_attn.o_proj"), "post_attn_norm", 1e-8)
        gate, up = mx.split(project(norm(x, "mlp.norm"), "mlp.gate_up_proj"), 2, axis=-1)
        return x + norm(project(gate * mx.sigmoid(gate) * up, "mlp.down_proj"), "post_ffn_norm", 1e-8)

    def forward(self, batch, train=0):
        x = self.embedding(batch.ids)
        checkpoints = []
        for i in range(DEPTH):
            if i % 13 == 0:
                progress(f"{'Reading' if train else 'Checking'} Glimmer layer {i+1} of {DEPTH}")
            if train:
                # No labels or states from the validation suffix enter the backward pass.
                checkpoints.append(x[:batch.end(train)])
                mx.eval(checkpoints[-1])
            x = self.block(x, i, batch)
            mx.eval(x)
        return x, checkpoints

    def head(self, states, weights):
        logits = self.linear(states * weights, self.output)
        return self.cap * mx.tanh(logits * (self.scale / self.cap))


def encode(folder, rows):
    tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
    source = (folder / "chat_template.jinja").read_text()
    render = ImmutableSandboxedEnvironment().from_string(
        source.replace("{%- generation %}", "").replace("{%- endgeneration %}", ""))
    def tokens(s):
        return tokenizer.encode(s, add_special_tokens=False).ids
    result = []
    for row in rows:
        prompt, answer = row["prompt"], row["answer"]
        if not prompt or not answer or any(sym in prompt + answer for sym in ("<|", "<image>", "<video>")):
            raise ValueError("Invalid example.")
        text = render.render(messages=[{"role": "user", "content": prompt}], add_generation_prompt=True,
                             bos_token="<|begin_of_text|>", reasoning_effort="low")
        if not text.endswith("<|start|>assistant"):
            raise ValueError("Incompatible Glimmer chat template.")
        result.append((tokens(text + " to=user<|message|>"), tokens(answer) + [tokenizer.token_to_id("<|eot|>")]))
    return result



def score(model, hidden, targets, weights):
    values, hits = [], []
    for positions, labels in targets:
        states = mx.fast.rms_norm(hidden[positions], None, 1e-5)
        logits = model.head(states, weights)
        values.append(float(mx.mean(mx.fast.cross_entropy(logits, labels)).item()))
        hits.append(int(mx.sum(mx.argmax(logits, axis=1) == labels).item()))
    return {"loss": float(np.mean(values)), "correct": sum(hits), "perCase": values, "hits": hits}



def gradients(model, batch, hidden, checkpoints, count, output_norm):
    # Equal weight per supervised token prevents very short replies dominating
    # a small local batch. Scale up during the half-precision backward pass.
    tokens = sum(len(labels) for _, labels in batch.targets[:count])
    def objective(states, weight, labels):
        normalized = mx.fast.rms_norm(states, None, 1e-5)
        logits = model.head(normalized, weight)
        return mx.sum(mx.fast.cross_entropy(logits, labels)) * (32.0 / tokens)

    derivative = mx.value_and_grad(objective, argnums=(0, 1))
    cotangent = mx.zeros_like(hidden[:batch.end(count)])
    final = mx.zeros_like(output_norm)
    for positions, labels in batch.targets[:count]:
        _, (dx, dw) = derivative(hidden[positions], output_norm, labels)
        cotangent[positions] = dx
        final = final + dw
        mx.eval(cotangent, final)
    del model.output

    # Recompute one layer at a time so the full model and optimizer state
    # never need to reside together in unified memory.
    gains = [mx.ones(n) for n in CHANNELS]
    result = {}
    for i in reversed(range(DEPTH)):
        if (i + 1) % 13 == 0:
            progress(f"Backpropagating through layer {i+1} of {DEPTH}")

        def step(states, *params):
            return model.block(states, i, batch, *params)

        _, (cotangent, *grads) = mx.vjp(step, [checkpoints.pop(), *gains], [cotangent])
        mx.eval(cotangent, grads)
        result[i] = [np.asarray(g, np.float32) / 32 for g in grads]
    return result, np.asarray(final, np.float32) / 32


def direction(gradient):
    rms = np.sqrt(np.mean(np.square(gradient)))
    if not np.isfinite(rms) or rms <= 0:
        raise ValueError("Missing or nonfinite Glimmer gradient.")
    return np.clip(gradient / rms, -3, 3)


def write_weights(model, output, update):
    """Only touch the known trainable segments. Read back and count every change."""
    with output.open("r+b") as f:
        def write(key, gradient=None, groups=1):
            dtype = "f2" if key.endswith(".scale") else "f4"
            old = model.read(key, dtype)
            values = update(key, old, gradient, groups).astype(dtype, copy=False)
            offset, size = model.tensors[key]
            if values.nbytes != size or not np.isfinite(values).all():
                raise ValueError("Invalid parameter update.")
            f.seek(offset)
            f.write(values.tobytes())
            f.seek(offset)
            stored = np.frombuffer(f.read(size), dtype=dtype)
            changed = int(np.count_nonzero(stored != old))
            if not changed or not np.array_equal(stored, values):
                raise ValueError("Incomplete update for " + key)
            return changed

        blocks = []
        for i in range(DEPTH):
            prefix = f"layers.{i}."
            counts = [write(prefix + key + ".weight", (i, j)) for j, key in enumerate(NORMS)]
            for j, (key, width, _) in enumerate(PROJECTIONS):
                counts.append(write(prefix + key + ".scale", (i, len(NORMS) + j), width // 256))
            blocks.append(counts)
        changed = write(NORM)
        f.flush()
        os.fsync(f.fileno())
    return {"blocks": blocks, "outputChanged": changed,
            "changed": sum(sum(layer) for layer in blocks) + changed}


def save_update(model, original, output, grads, final):
    # Limit the predicted first-order change across the entire stack.
    slope = sum(float(np.dot(g, direction(g))) for layer in grads.values() for g in layer)
    rate = np.clip(0.25 / slope, 0.00018, 0.0008).astype(np.float32)
    clone = ctypes.CDLL(None, use_errno=True).clonefile
    clone.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
    if clone(bytes(model.path.resolve()), bytes(output), 0):
        raise OSError(ctypes.get_errno(), "An APFS model clone could not be created.")
    output.chmod(0o600)

    def propose(key, old, position, groups):
        base = np.asarray(original.read(key, old.dtype), np.float32)
        if position is None:
            return base + np.clip(old - base - 0.002 * direction(final), -0.08, 0.08)
        layer, index = position
        # Row scaling is equivalent to scaling the row's groups before
        # dequantization, up to FP16 rounding. Bound cumulative drift.
        gain = 1 - rate * direction(grads[layer][index])
        proposed = old.reshape(-1, groups) * gain[:, None]
        bound = np.abs(base) * 0.02
        return np.clip(proposed.ravel(), base - bound, base + bound)

    return {**write_weights(model, output, propose), "rate": float(rate)}


def backoff(model, output, attempt):
    """Damp an overlarge update without recomputing the gradients."""
    candidate = Glimmer(output)
    # Most FP16 changes are a single ULP. Retain a seeded subset rather
    # than rounding every changed scale back to its old value. Both
    # endpoints obey the original drift bound.
    rng = np.random.default_rng(52 + attempt)

    def damp(key, old, _position, _groups):
        new = candidate.read(key, old.dtype)
        if old.dtype == np.float16:
            return np.where(rng.integers(6, size=old.size, dtype=np.uint8) == 0, new, old)
        return old + (new - old) / 6

    return {**write_weights(model, output, damp), "fraction": 6 ** -(attempt + 1)}


def evaluate_update(output, batch, count):
    # Reopen the native image and recompute every hidden state from disk.
    # Reusing parent activations would measure only the final normalization.
    saved = Glimmer(output)
    updated, _ = saved.forward(batch)
    saved.output = saved.matrix("lm_head", WIDTH)
    weights = mx.array(saved.read(NORM))
    after = score(saved, updated, batch.targets[count:], weights)
    return after, score(saved, updated, batch.targets[:count], weights)["loss"]


def train(spec):
    mx.set_cache_limit(384 * 1024**2)
    base, parent, output = (Path(spec[key]) for key in ("base", "parent", "output"))
    model = Glimmer(parent)
    rows, held = spec["train"], spec["holdout"]
    count = len(rows)
    if not 1 <= count <= 32 or len(held) != 4 or len({r["prompt"].casefold() for r in rows + held}) != count + len(held):
        raise ValueError("Need separate training and held-out examples.")
    batch = Batch(encode(Path(spec["tokenizer"]), rows + held))
    hidden, checkpoints = model.forward(batch, count)
    model.output = model.matrix("lm_head", WIDTH)
    initial = mx.array(model.read(NORM))
    before = score(model, hidden, batch.targets[count:], initial)
    training = score(model, hidden, batch.targets[:count], initial)
    grads, final = gradients(model, batch, hidden, checkpoints, count, initial)
    update = save_update(model, Glimmer(base), output, grads, final)

    after, train_after = evaluate_update(output, batch, count)
    for attempt in range(2):
        if train_after >= training["loss"] or after["loss"] >= before["loss"]:
            break
        lost_hit = any(new < old for new, old in zip(after["hits"], before["hits"]))
        worse_case = any(new > old + 0.02 for new, old in zip(after["perCase"], before["perCase"]))
        if not lost_hit and not worse_case:
            break
        progress("Reducing the step to preserve answer accuracy")
        update = backoff(model, output, attempt)
        after, train_after = evaluate_update(output, batch, count)
    return {**update, "before": before, "after": after, "trainBefore": training["loss"], "trainAfter": train_after}


if __name__ == "__main__":
    os.umask(0o077)
    print(json.dumps({"result": train(json.load(sys.stdin))}, allow_nan=False))
