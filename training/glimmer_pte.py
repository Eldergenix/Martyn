"""Muse Glimmer 1.5 PTE text inference with an unmerged GGUF LoRA.

Muse's native batching executable cannot attach low-rank factors. Reuse its
chat template, stream parser, tool protocol and server with an MLX worker.
Load the original Metal weights without rewriting any quantized coefficients.
"""
import argparse
import hashlib
from pathlib import Path
import struct
import sys
import threading

import gguf
import mlx.core as mx
import numpy as np

CONTEXT = 8192
MODEL = "glimmer_1_5"
SNAPSHOT = "e290bb1556dce9ffc4d90b19ee819ea3b5ad89f9/metal-int4-text/model.pte"
HEADER = "60eba757018b3fb5b3ee0ab58d88fb1f4974c0a3a58444ca37e25801a8fa1252"
WIDTH = 6656


# ExecuTorch schema/program.fbs, ET12. Only interpret the checked export,
# never infer a layout from a file name, model name or tensor count.
def segments(path):
    with path.open("rb") as file:
        data = file.read(189280)
    if path.stat().st_size != 16239454976 or hashlib.sha256(data).hexdigest() != HEADER:
        raise ValueError("Unexpected Glimmer PTE layout")

    def read(fmt, pos):
        return struct.unpack_from("<" + fmt, data, pos)[0]

    def ref(pos):
        return pos + read("I", pos)

    def field(table, index):
        vtable = table - read("i", table)
        entry = 4 + 2 * index
        offset = read("H", vtable + entry) if entry < read("H", vtable) else 0
        return table + offset if offset else None

    def vector(index):
        start = ref(field(ref(0), index))
        return (ref(start + 4 + 4 * i) for i in range(read("I", start)))

    start = read("Q", 24)
    ranges = []
    for item in vector(4):
        offset = field(item, 0)
        ranges.append((start + (read("Q", offset) if offset else 0), read("Q", field(item, 1))))
    tensors = {}
    for item in vector(7):
        pos = ref(field(item, 0))
        name = data[pos + 4:pos + 4 + read("I", pos)].decode().split("/", 1)[-1]
        if name.startswith("target."):
            index = field(item, 1)
            tensors[name[7:]] = ranges[read("I", index) if index else 0]
    return tensors


def projections():
    for i in range(52):
        prefix = f"layers.{i}."
        for key, width, parts in [
            ("self_attn.qkv_proj", WIDTH, [("attn_q", 4096), ("attn_k", 256), ("attn_v", 256), ("attn_gate", 4096)]),
            ("self_attn.o_proj", 4096, [("attn_output", WIDTH)]),
            ("mlp.gate_up_proj", WIDTH, [("ffn_gate", 19968), ("ffn_up", 19968)]),
            ("mlp.down_proj", 19968, [("ffn_down", WIDTH)]),
        ]:
            yield prefix + key, width, [(f"blk.{i}.{name}.weight", size) for name, size in parts]
    yield "lm_head", WIDTH, [("output.weight", 202048)]


class Decoder:
    def __init__(self, base, adapter, strength):
        if not mx.metal.is_available():
            raise ValueError("Glimmer PTE inference requires MLX on Apple silicon")
        if not str(base).endswith("/snapshots/" + SNAPSHOT):
            raise ValueError("Select the validated Muse Glimmer 1.5 PTE snapshot")
        # Reserve space for live attention state instead of idle Metal buffers.
        mx.set_cache_limit(128 * 1024**2)
        tensors = segments(base)
        factors = {}
        if strength not in (1., .5, .25, .125) or not adapter and strength != 1.:
            raise ValueError("Select a supported nonzero LoRA strength")
        self.strength = strength
        self.sha = None
        if adapter:
            with adapter.open("rb") as file:
                self.sha = hashlib.file_digest(file, "sha256").hexdigest()
            reader = gguf.GGUFReader(str(adapter))
            if (reader.fields["adapter.lora.alpha"].contents() != 16 or
                    reader.fields["general.architecture"].contents() != "muse-glimmer" or len(reader.tensors) != 834):
                raise ValueError("Expected a full rank-8 Glimmer LoRA with alpha 16")
            factors = {t.name: t.data for t in reader.tensors}

        def read(key, dtype="f4"):
            off, size = tensors[key]
            return np.memmap(base, dtype, "r", offset=off, shape=(size // np.dtype(dtype).itemsize,))

        self.embedding = [read("embed_tokens." + key, dtype).reshape(202048, -1) for key, dtype in (
            ("codes_int4_to_packed", "u4"), ("codes_int4_scales", "f4"), ("zero_point_to_biases", "f4"))]
        self.scale = float(read("output_multiplier")[0])
        self.cap = float(read("logit_softcap")[0])
        self.rotary = ["layers.%d.self_attn.inv_freq" % i in tensors for i in range(52)]
        self.norms = {k: mx.array(read(k)) for k in tensors if k.endswith("norm.weight")}
        self.layers = {}
        self.pairs = 0
        for key, width, parts in projections():
            rows = sum(size for _, size in parts)
            codes = mx.array(read(key + ".codes.unsigned_int4", "u4").reshape(rows, width // 8))
            # The PTE stores (q + offset) * scale for 256 adjacent columns.
            # MLX uses q * scale + bias with 128 columns per group.
            def groups(suffix):
                return mx.repeat(mx.array(read(key + suffix, "f2").reshape(rows, width // 256)), 2, axis=1)
            scale = groups(".scale")
            matrix = codes, scale, scale * groups(".offset")
            pairs = []
            if adapter:
                for name, size in parts:
                    a, b = (factors.pop(name + ".lora_" + side) for side in ("a", "b"))
                    if (a.shape != (8, width) or b.shape != (size, 8) or
                            any(x.dtype != np.float32 or not np.isfinite(x).all() for x in (a, b))):
                        raise ValueError("Incompatible LoRA " + name)
                    pairs.append((mx.array(a), mx.array(b)))
                    self.pairs += 1
            mx.eval(matrix, pairs)
            self.layers[key] = (matrix, pairs)
        if factors or adapter and self.pairs != 417:
            raise ValueError("Incomplete Glimmer LoRA")

    def project(self, name, x):
        matrix, pairs = self.layers[name]
        out = mx.quantized_matmul(x.astype(mx.float16), *matrix, group_size=128, bits=4).astype(mx.float32)
        if pairs:
            # Fused PTE projections concatenate separate GGUF output rows.
            updates = [(x @ a.T) @ b.T for a, b in pairs]
            out = out + mx.concatenate(updates, axis=-1) * (self.strength * 16 / 8)
        return out

    def forward(self, ids, position, cache, *, need_logits=True):
        x = mx.dequantize(*(mx.array(view[ids]) for view in self.embedding), group_size=128, bits=4)
        x = mx.fast.rms_norm(x, None, 1e-5)
        for layer, local in enumerate(self.rotary):
            key = f"layers.{layer}."
            def norm(x, name, eps=1e-5):
                return mx.fast.rms_norm(x, self.norms[key + name + ".weight"], eps)

            pre = norm(x, "self_attn.qkv_proj_norm")
            q, k, v, gate = mx.split(self.project(key + "self_attn.qkv_proj", pre), [4096, 4352, 4608], axis=1)
            def heads(values):
                return values.reshape(1, len(ids), -1, 128).swapaxes(1, 2)

            q = mx.fast.rms_norm(heads(q), None, 1e-5) * 3.87
            k = mx.fast.rms_norm(heads(k), None, 1e-5)
            if local:
                q, k = (mx.fast.rope(value, 128, traditional=True, base=500000., scale=1., offset=position)
                        for value in (q, k))
            q, k, v = (item.astype(mx.float16) for item in (q, k, heads(v)))
            if position:
                k, v = (mx.concatenate([old, new], axis=2) for old, new in zip(cache[layer], (k, v)))
            cache[layer] = (k[:, :, -2047:], v[:, :, -2047:]) if local else (k, v)
            mask = "causal" if len(ids) > 1 else None
            if local and k.shape[2] > 2048:
                idx = mx.arange(k.shape[2])
                delta = idx[-len(ids):, None] - idx
                mask = (delta >= 0) & (delta < 2048)
            att = mx.fast.scaled_dot_product_attention(q, k, v, scale=128 ** -0.5, mask=mask)
            gated = att.swapaxes(1, 2).reshape(len(ids), -1).astype(mx.float32) * mx.sigmoid(gate)
            x = x + norm(self.project(key + "self_attn.o_proj", gated), "post_attn_norm", 1e-8)
            gate, up = mx.split(self.project(key + "mlp.gate_up_proj", norm(x, "mlp.norm")), 2, axis=1)
            x = x + norm(self.project(key + "mlp.down_proj", gate * mx.sigmoid(gate) * up), "post_ffn_norm", 1e-8)
        # Only the last prompt block predicts a token. The 202,048-row
        # vocabulary projection is unnecessary when only warming the KV cache.
        if not need_logits:
            return None
        hidden = mx.fast.rms_norm(x[-1:], self.norms["output_norm.weight"], 1e-5)
        logits = self.project("lm_head", hidden)
        return self.cap * mx.tanh(logits[0] * (self.scale / self.cap))


class Worker:
    supports_image = False

    def __init__(self, decoder, tokenizer):
        self.decoder = decoder
        self.tokenizer = tokenizer
        self.cancelled = threading.Event()
        self.prefix = None

    def prefill(self, tokens):
        # One worker belongs to one loaded model/adapter and serves a single
        # request at a time. Reuse only an exact token prefix. Never truncate an
        # old rolling window: it would be missing earlier keys after a rewind.
        cache = [None] * len(self.decoder.rotary)
        start = 0
        if self.prefix:
            saved, state = self.prefix
            self.prefix = None
            if len(tokens) > len(saved) and tokens[:len(saved)] == saved:
                start, cache = len(saved), state
            del state

        # Keep the last full block before the assistant header. A tool reply
        # may change the tail. Forward replaces (never mutates) each KV pair,
        # so a shallow snapshot preserves both local and full attention.
        block = 256
        boundary = (len(tokens) - 32) // block * block
        snapshot = None
        for offset in range(start, len(tokens), block):
            if self.cancelled.is_set():
                return None, cache, None
            if offset == boundary and offset:
                snapshot = (tokens[:offset], cache.copy())
            last = offset + block >= len(tokens)
            logits = self.decoder.forward(tokens[offset:offset + block], offset, cache, need_logits=last)
            if last:
                mx.eval(logits, cache)
            else:
                mx.eval(cache)
        return logits, cache, snapshot

    def stop(self):
        self.cancelled.set()
        return True

    def generate(self, prompt, request, emit, report):
        from tokenizers.decoders import DecodeStream
        from muse_inference._vendor.llm_server.worker_client import WorkerStats
        self.cancelled.clear()
        tok = self.tokenizer
        tokens = [tok.token_to_id("<|begin_of_text|>")]
        for part in request.prompt_segments or [{"text": prompt}]:
            if "text" in part:
                tokens.extend(tok.encode(part["text"], add_special_tokens=False).ids)
            elif "ids" in part:
                tokens.extend(part["ids"])
            else:
                raise ValueError("Only Glimmer text prompts are supported")
        if len(tokens) >= CONTEXT or request.ignore_eos:
            raise ValueError("Prompt exceeds context or requests generation past EOS")
        # The Muse serving layer handles inline stop strings and cancels the
        # stream. Only EOT and EOS are terminal tokens (EOM also ends reasoning).
        ends = {tok.token_to_id(k) for k in ("<|end_of_text|>", "<|eot|>")}
        stream = DecodeStream()
        generated = []
        finish = "length"
        logits, cache, snapshot = self.prefill(tokens)
        total = min(request.max_new_tokens, CONTEXT - len(tokens))
        # In low-effort chat, keep some of the completion budget for an
        # actual answer. Only intervene in an unfinished initial self turn,
        # and leave tool dispatch and higher-effort decoding unchanged.
        system = (request.prompt_segments[0].get("text", "") if request.prompt_segments else prompt).partition("<|eot|>")[0]
        reserve = (total >= 128 and "Reasoning strength: 8." in system
                   and system.endswith('# Valid recipients: "self", "commentary", "user".'))
        private = tok.encode(" to=self<|message|>", add_special_tokens=False).ids
        public = tok.encode("<|eom|><|start|>assistant to=user<|message|>", add_special_tokens=False).ids
        # Count the channel transition against the same limit and send it
        # through the normal tokenizer, KV cache and Muse stream parser.
        boundary = total // 2
        switching = False
        for i in range(total):
            if self.cancelled.is_set():
                break
            if i:
                logits = self.decoder.forward([generated[-1]], len(tokens) + i - 1, cache)
            if reserve and i == boundary:
                switching = generated[:len(private)] == private and public[0] not in generated
            if switching and i - boundary < len(public):
                token = public[i - boundary]
                mx.eval(logits)
            else:
                token = mx.argmax(logits).item()
            if token in ends:
                finish = "stop"
                break
            generated.append(token)
            text = stream.step(tok, token)
            if text:
                emit(text)
        report(WorkerStats(num_prompt_tokens=len(tokens), num_generated_tokens=len(generated),
                           generated_token_ids=generated, finish_reason=finish, matched_stop="",
                           cancelled=self.cancelled.is_set()))
        if not self.cancelled.is_set():
            self.prefix = snapshot


def serve(args):
    # Reuse the installed Muse 1.5 request/response implementation. No model
    # code, dependencies or templates are fetched from the network.
    packages = Path.home() / "Applications/Muse Glimmer 1.5/.venv/lib/python3.12/site-packages"
    sys.path.append(str(packages))
    import uvicorn
    from tokenizers import Tokenizer
    from muse_inference._glimmer_chat import SelectedTemplate, SelectedTemplateChat
    from muse_inference._vendor.glimmer import serve as muse
    from muse_inference._vendor.glimmer.stream_parser import MuseGlimmerStreamParser, MuseGlimmerToolReasoningParser
    from muse_inference._vendor.llm_server.server import build_app
    from muse_inference._vendor.llm_server.session_runtime import SessionRuntime

    folder = packages / "muse_inference/tokenizers/glimmer_1_5"
    template = SelectedTemplate(str(folder), assistant_header=muse._ASSISTANT_HEADER,
                                strip_rendered_bos=True, append_generation_prompt_after_tool_response=True,
                                reasoning_efforts=("low", "medium", "high", "xhigh"))
    template.generation_preamble()
    decoder = Decoder(args.model, args.adapter, args.scale)
    runtime = SessionRuntime(Worker(decoder, Tokenizer.from_file(str(folder / "tokenizer.json"))))
    chat = SelectedTemplateChat(runtime, template, MODEL, max_context=CONTEXT, default_max_tokens=2048,
                                tool_detector_cls=muse._tool_detector("atem"), prompt_token_offset=1,
                                content_filter_specials=muse._MUSE_GLIMMER_HEADER_SPECIALS,
                                reasoning_extractor=muse._extract_muse_glimmer_reasoning,
                                streaming_parser_factory=MuseGlimmerStreamParser,
                                tool_reasoning_parser_factory=MuseGlimmerToolReasoningParser,
                                reasoning_token_counter=template.count_reasoning_tokens)
    app = build_app(chat, MODEL, max_context=CONTEXT, max_concurrent_requests=1)

    @app.get("/lora-adapters")
    async def adapters():
        return [{"sha256": decoder.sha, "scale": decoder.strength, "pairs": decoder.pairs}] if decoder.sha else []

    print(f"Model: {args.model}", file=sys.stderr, flush=True)
    uvicorn.run(app, uds=args.socket, access_log=False)


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--model", type=Path, required=True)
    cli.add_argument("--adapter", type=Path)
    cli.add_argument("--socket", required=True)
    cli.add_argument("--scale", type=float, default=1.)
    serve(cli.parse_args())
