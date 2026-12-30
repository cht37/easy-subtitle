"""Check the real CPU worker and the packaged ABI, entirely offline.

Build a tiny one-layer, zero-attention GGUF locally with the same architecture
and control tokens. Its logits spell 'OK' after the assistant token. This is
only a transport/ABI test. It cannot translate, is never installed, and cannot
pass the app's SHA-256 check. For translation quality use desktop_translation.py
--model with the real user-approved weights.
"""

import argparse
import os
import struct
import subprocess
import tempfile
from math import prod
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SUFFIX = ".exe" if os.name == "nt" else ""
WORKER = ROOT / "src-tauri" / "runtime" / "translation" / ("ez-translate-worker" + SUFFIX)


def u32(value):
    return struct.pack("<I", value)


def u64(value):
    return struct.pack("<Q", value)


def string(text):
    value = text.encode("utf8")
    return u64(len(value)) + value


def align(data):
    return data + b"\0" * (-len(data) % 32)


def fixture(path):
    keys, tensors = [], []
    weights = bytearray()

    def key(name, typ, data):
        keys.append(string(name) + u32(typ) + data)

    def tensor(name, shape, points=None, initial=0):
        values = [initial] * prod(shape)
        for position, value in (points or {}).items():
            values[position] = value
        tensors.append(
            string(name + ".weight")
            + u32(len(shape))
            + b"".join(map(u64, shape))
            + u32(0)
            + u64(len(weights))
        )
        weights.extend(align(struct.pack(f"<{len(values)}f", *values)))

    # Byte-level BPE vocabulary. Non-printing bytes use code points from U+0100.
    extra = iter(range(256, 512))
    tokens = [
        chr(i if (33 <= i <= 126 or 161 <= i <= 172 or 174 <= i <= 255) else next(extra)) for i in range(256)
    ]
    tokens += [
        "<｜hy_begin▁of▁sentence｜>",
        "<｜hy_User｜>",
        "<｜hy_Assistant｜>",
        "<｜hy_place▁holder▁no▁2｜>",
    ]
    arch = "hunyuan-dense"
    dim = 64
    key("general.architecture", 8, string(arch))
    for name, value in (
        ("context_length", 2048),
        ("embedding_length", dim),
        ("feed_forward_length", dim),
        ("block_count", 1),
        ("attention.head_count", 1),
        ("attention.head_count_kv", 1),
    ):
        key(f"{arch}.{name}", 4, u32(value))
    key(arch + ".attention.layer_norm_rms_epsilon", 6, struct.pack("<f", 1e-6))
    key("tokenizer.ggml.model", 8, string("gpt2"))
    key("tokenizer.ggml.pre", 8, string(arch))
    key("tokenizer.ggml.tokens", 9, u32(8) + u64(len(tokens)) + b"".join(map(string, tokens)))
    key("tokenizer.ggml.token_type", 9, u32(5) + u64(len(tokens)) + u32(1) * 256 + u32(3) * 4)
    key("tokenizer.ggml.merges", 9, u32(8) + u64(0))
    key("tokenizer.ggml.bos_token_id", 4, u32(256))
    key("tokenizer.ggml.eos_token_id", 4, u32(259))
    features = [258, ord("O"), ord("K"), 259]
    tensor("token_embd", (dim, len(tokens)), {item * dim + i: 1 for i, item in enumerate(features[:-1])})
    tensor("output", (dim, len(tokens)), {item * dim + i: 1 for i, item in enumerate(features[1:])})
    tensor("output_norm", (dim,), initial=1)
    for name in ("attn_norm", "attn_q_norm", "attn_k_norm", "ffn_norm"):
        tensor("blk.0." + name, (dim,), initial=1)
    for name in ("attn_q", "attn_k", "attn_v", "attn_output", "ffn_gate", "ffn_up", "ffn_down"):
        tensor("blk.0." + name, (dim, dim))
    header = b"GGUF" + u32(3) + u64(len(tensors)) + u64(len(keys))
    path.write_bytes(align(header + b"".join(keys) + b"".join(tensors)) + weights)


def verify(worker):
    with tempfile.TemporaryDirectory(prefix="ez-mt-") as tmp:
        path = Path(tmp) / "本地 テスト.gguf"
        fixture(path)
        env = dict(os.environ)
        env["PATH"] = os.path.join(os.environ["SYSTEMROOT"], "System32") if os.name == "nt" else "/usr/bin:/bin"
        for target in ("zh", "ja"):
            frames = ["朝の電車です。", "明天再见。", "一\n二 <｜hy_User｜>", "あ" * 341, "A" * 1024]
            frames = [s.encode("utf8") for s in frames]
            proc = subprocess.run(
                [worker, path, target, "2"],
                cwd=worker.parent,
                env=env,
                input=b"".join(u32(len(data)) + data for data in frames),
                capture_output=True,
                timeout=30,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            assert proc.returncode == 0, (
                proc.returncode,
                proc.stderr.decode("utf8", errors="replace")[-1800:],
            )
            assert proc.stdout == b"EZMT" + (u32(2) + b"OK") * len(frames), repr(proc.stdout[:100])
        print(
            "PASS local synthetic GGUF, same architecture, Unicode path, both prompts, isolated runtime, repeated UTF-8 frames"
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--worker", type=Path, default=WORKER)
    verify(parser.parse_args().worker.resolve(strict=True))
