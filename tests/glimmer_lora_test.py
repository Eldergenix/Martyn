"""Small numerical checks for the Apple MLX worker. No model download or server."""
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "training"))
import gguf
import mlx.core as mx
import numpy as np

from glimmer_layers import Decoder, NORMS, PROJECTIONS, linear, unpack


class GlimmerTests(unittest.TestCase):
    def test_packed_blocks(self):
        rng = np.random.default_rng(3)
        for kind in (gguf.GGMLQuantizationType.Q4_K, gguf.GGMLQuantizationType.Q6_K):
            size = gguf.GGML_QUANT_SIZES[kind][1]
            data = rng.integers(0, 256, (6, size), dtype=np.uint8)
            # Use finite, exactly representable half-precision block multipliers.
            data[:, :4 if size == 144 else 0] = 0
            if size == 144:
                data[:, :4] = [0, 20, 0, 16]
            else:
                data[:, -2:] = [0, 20]
            tensor = SimpleNamespace(tensor_type=kind, data=data.reshape(1, 1, 3, -1), shape=(512, 3))
            expected = gguf.dequantize(data, kind).reshape(3, -1).astype(np.float16)
            np.testing.assert_array_equal(np.asarray(unpack(tensor)), expected)

    def test_reverse_replay_matches_joint_autodiff(self):
        # Compare the memory-bounded reverse pass against one autodiff graph.
        # This catches misplaced target offsets, lost prompt gradients and mixing
        # the A/B factors of adjacent projections, even when every norm is nonzero.
        model = Decoder.__new__(Decoder)
        model.layers, model.heads, model.kv_heads, model.dim = 2, 4, 2, 8
        model.pattern, model.theta, model.eps = [True, False], 500000.0, 1e-5
        model.scale, model.cap = 0.2, 20.0
        model.targets = [tuple(f"blk.{i}.{k}.weight" for k in PROJECTIONS) for i in range(2)]
        model.targets.append(("output.weight",))
        rng = np.random.default_rng(42)
        model.weights = {}

        def weight(key, n, m=None):
            data = (rng.normal(0, .15, (n, m)) if m else np.ones(n)).astype(np.float32)
            model.weights[key] = SimpleNamespace(tensor_type=gguf.GGMLQuantizationType.F32,
                                                  data=data, shape=data.shape[::-1])

        weight("token_embd.weight", 24, 32)
        weight("output.weight", 24, 32)
        weight("output_norm.weight", 32)
        for i in range(2):
            for name in NORMS:
                weight(f"blk.{i}.{name}.weight", 8 if name in ("attn_q_norm", "attn_k_norm") else 32)
            for name in PROJECTIONS:
                weight(f"blk.{i}.{name}.weight", 16 if name in ("attn_k", "attn_v") else 32, 32)
        params = {k: (a, b + 0.01) for k, (a, b) in model.initialize().items()}
        prompt, target = [4, 6, 8], [5, 1, 2]
        loss, gradients = model.gradients(params, prompt, target)

        def direct(p, prompt=prompt, target=target):
            x = model.embedding(prompt + target[:-1])
            for i in range(2):
                x = model.block(i)(x, *(t for name in model.targets[i] for t in p[name]))
            h = mx.fast.rms_norm(x[len(prompt)-1:], None, model.eps)
            logits = linear(h, unpack(model.weights["output.weight"]), p["output.weight"])
            logits = model.cap * mx.tanh(logits * (model.scale / model.cap))
            return mx.mean(mx.fast.cross_entropy(logits, mx.array(target)))

        value, expected = mx.value_and_grad(direct)(params)
        self.assertAlmostEqual(value.item(), loss, places=5)
        for key, pair in expected.items():
            for got, want in zip(gradients[key], pair):
                np.testing.assert_allclose(np.asarray(got), np.asarray(want), atol=2e-6, rtol=2e-4, err_msg=key)

        # Changing another task's prompt length, supervised span and weight
        # must not introduce cross-task attention or supervise padding.
        other = ([1, 3, 7, 4], [8, 1, 2, 3])
        # Weight losses before differentiation, as in ordinary batch training.
        # Scaling gradients after FP16 backprop would round at different points.
        expected_loss, separate = mx.value_and_grad(
            lambda p: (direct(p) - 0.2 * direct(p, *other)) / 2
        )(params)
        combined, mixed = model.batch_gradients(params, [(prompt, target, 1.0), (*other, -0.2)])
        self.assertAlmostEqual(combined, expected_loss.item(), places=5)
        for key in separate:
            for got, want in zip(mixed[key], separate[key]):
                np.testing.assert_allclose(np.asarray(got), np.asarray(want),
                                           atol=3e-6, rtol=4e-4, err_msg=key)


if __name__ == "__main__":
    unittest.main()
