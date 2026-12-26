"""Local embeddings with fastembed (ONNX, CPU). No API key, no per-token cost.

BAAI/bge-small-en-v1.5 gives 384-dim normalized vectors. Queries get the BGE
retrieval instruction prefix; passages are embedded as-is.
"""

from __future__ import annotations

import threading
from functools import lru_cache

from .config import settings

QUERY_PREFIX = "Represent this sentence for searching relevant passages: "
_lock = threading.Lock()


@lru_cache(maxsize=1)
def _model():
    from fastembed import TextEmbedding

    return TextEmbedding(settings.embedding_model)


def approx_tokens(text: str) -> int:
    return max(1, len(text) // 4)


def embed_passages(texts: list[str], batch_size: int = 32) -> list[list[float]]:
    if not texts:
        return []
    # fastembed truncates to 512 tokens; trim very long passages ourselves to keep memory flat
    trimmed = [t[:6000] for t in texts]
    with _lock:
        return [v.tolist() for v in _model().embed(trimmed, batch_size=batch_size)]


@lru_cache(maxsize=512)
def _embed_query_cached(text: str) -> tuple[float, ...]:
    with _lock:
        vec = next(iter(_model().embed([QUERY_PREFIX + text])))
    return tuple(float(x) for x in vec)


def embed_query(text: str) -> list[float]:
    return list(_embed_query_cached(text.strip()[:2000]))


def warm() -> None:
    embed_query("warm up")
