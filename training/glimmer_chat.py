"""Managed chat entry point. The benchmark pins glimmer_pte.py by digest."""
import argparse
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import glimmer_pte as pte


class ChatWorker(pte.Worker):
    def prefill(self, tokens):
        if len(tokens) <= 32_768:
            return super().prefill(tokens)
        # At long lengths a saved prompt can double the full-attention KV
        # footprint. Keep only the live cache and evaluate one block at a time.
        self.prefix = None
        cache = [None] * len(self.decoder.rotary)
        for offset in range(0, len(tokens), 256):
            if self.cancelled.is_set():
                return None, cache, None
            last = offset + 256 >= len(tokens)
            logits = self.decoder.forward(tokens[offset:offset + 256], offset, cache, need_logits=last)
            if last:
                pte.mx.eval(logits, cache)
            else:
                pte.mx.eval(cache)
        return logits, cache, None


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--context", type=int, required=True)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--adapter", type=Path, required=True)
    parser.add_argument("--scale", type=float, required=True)
    parser.add_argument("--socket", required=True)
    args = parser.parse_args()
    if not 1 <= args.context <= 1_048_576:
        parser.error("Invalid Glimmer context")
    # Both the Muse admission check and the decode loop use this process's
    # CONTEXT. Reuse the exact template, weights, LoRA validation and parser.
    pte.CONTEXT = args.context
    pte.Worker = ChatWorker
    pte.serve(args)
